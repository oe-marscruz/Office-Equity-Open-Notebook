using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Net.Sockets;
using System.Text;
using System.Text.Json;
using System.Threading.Tasks;

namespace OfficeEquityOpenNotebook
{
    public class RunningService
    {
        public ServiceConfig Config { get; }
        public Process Process { get; }

        public RunningService(ServiceConfig config, Process process)
        {
            Config = config;
            Process = process;
        }
    }

    public class ServiceManager
    {
        public string RuntimePath { get; }
        public string DataDir { get; }
        public string LogDir { get; }

        private readonly List<RunningService> _services = new();
        private readonly object _lock = new();

        /// <summary>
        /// Reports whether the fields needed to launch the supervised
        /// services are present, failing fast on any empty one.
        /// </summary>
        public static bool ValidateStartupConfig(string runtimePath, string dataDir, string encryptionKey)
        {
            return !string.IsNullOrEmpty(runtimePath)
                && !string.IsNullOrEmpty(dataDir)
                && !string.IsNullOrEmpty(encryptionKey);
        }

        /// <summary>
        /// Classifies a supervised child's exit. An intentionally killed
        /// service is expected whatever code or signal it reports; any other
        /// non-zero exit is a crash the supervisor must report.
        /// </summary>
        public static bool IsUnexpectedServiceExit(int exitCode, bool killedIntentional)
        {
            if (killedIntentional)
            {
                return false;
            }
            return exitCode != 0;
        }

        public ServiceManager(string runtimePath, string dataDir, string logDir)
        {
            RuntimePath = runtimePath;
            DataDir = dataDir;
            LogDir = logDir;

            Directory.CreateDirectory(DataDir);
            Directory.CreateDirectory(LogDir);
        }

        public static string ResolveRuntimePath()
        {
            string baseDir = AppContext.BaseDirectory;
            string prodPath = Path.Combine(baseDir, "resources", "runtime");
            if (Directory.Exists(prodPath))
            {
                return prodPath;
            }
            return Path.GetFullPath(Path.Combine(".", "resources", "runtime"));
        }

        public static List<string> CheckMissingFiles(string runtimePath)
        {
            var missing = new List<string>();
            string[] required = new[]
            {
                Path.Combine(runtimePath, "surreal", "surreal.exe"),
                Path.Combine(runtimePath, "backend", "open_notebook"),
                Path.Combine(runtimePath, "frontend", "server.js"),
                Path.Combine(runtimePath, "manifest.json")
            };

            foreach (var req in required)
            {
                if (!File.Exists(req))
                {
                    missing.Add(req);
                }
            }
            return missing;
        }

        public static bool IsPortOpen(int port)
        {
            try
            {
                using var client = new TcpClient();
                var result = client.BeginConnect("127.0.0.1", port, null, null);
                bool success = result.AsyncWaitHandle.WaitOne(TimeSpan.FromSeconds(1));
                if (success)
                {
                    client.EndConnect(result);
                    return true;
                }
                return false;
            }
            catch
            {
                return false;
            }
        }

        public static async Task<bool> WaitForPortAsync(int port, TimeSpan timeout)
        {
            var deadline = DateTime.UtcNow.Add(timeout);
            while (DateTime.UtcNow < deadline)
            {
                if (IsPortOpen(port)) return true;
                await Task.Delay(250);
            }
            return false;
        }

        public async Task StartServicesAsync()
        {
            lock (_lock)
            {
                _services.Clear();
            }

            string datastoreDir = Path.Combine(DataDir, Credentials.DatabaseDirname);
            Directory.CreateDirectory(datastoreDir);
            string datastorePath = Path.Combine(datastoreDir, Credentials.DatabaseFilename);

            DatabaseCredentials credentials = Credentials.ResolveDatabaseCredentials(DataDir);
            if (credentials.Source == CredentialSource.LegacyUnmigrated)
            {
                throw new CredentialException(
                    "Credential migration is required for this installation",
                    CredentialErrorCodes.InvalidSecretsFile,
                    DataDir);
            }
            CredentialEnvironment credentialEnv = Credentials.BuildCredentialEnvironment(credentials);
            string encryptionKey = Credentials.EnsureEncryptionKey(DataDir);

            var configs = ServiceConfiguration.Create(RuntimePath, datastorePath, credentialEnv, encryptionKey);
            foreach (var cfg in configs)
            {
                var running = SpawnService(cfg);
                lock (_lock)
                {
                    _services.Add(running);
                }

                if (cfg.ReadinessPort > 0 &&
                    !await WaitForPortAsync(cfg.ReadinessPort, TimeSpan.FromSeconds(cfg.TimeoutSec)))
                {
                    throw new InvalidOperationException($"Readiness check failed for service '{cfg.Name}' on port {cfg.ReadinessPort}");
                }
            }
        }

        private RunningService SpawnService(ServiceConfig cfg)
        {
            var psi = new ProcessStartInfo
            {
                FileName = cfg.Executable,
                WorkingDirectory = cfg.Cwd,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true
            };

            foreach (var arg in cfg.Args)
            {
                psi.ArgumentList.Add(arg);
            }

            foreach (var kv in cfg.Env)
            {
                psi.EnvironmentVariables[kv.Key] = kv.Value;
            }

            var proc = new Process { StartInfo = psi };
            proc.Start();

            // A child that cannot be contained in the job object would outlive
            // the app and keep its port bound, so the failure is fatal for the
            // service being started and the process is torn down rather than
            // orphaned.
            try
            {
                JobObjectNative.ApplyProcessContainment(proc);
            }
            catch
            {
                try
                {
                    proc.Kill(entireProcessTree: true);
                }
                catch
                {
                    // The process is already gone; the containment failure is
                    // the error to report.
                }
                throw;
            }

            StartLogStream(cfg.Name, proc.StandardOutput, proc.StandardError);

            return new RunningService(cfg, proc);
        }

        private void StartLogStream(string serviceName, StreamReader stdout, StreamReader stderr)
        {
            _ = Task.Run(async () =>
            {
                try
                {
                    string logFile = Path.Combine(LogDir, $"{serviceName}.log");
                    // A single task consumes both output streams through one
                    // writer: two independent append handles race on Windows
                    // and can clobber each other's lines.
                    using var writer = new StreamWriter(
                        new FileStream(logFile, FileMode.Append, FileAccess.Write, FileShare.ReadWrite),
                        new UTF8Encoding(encoderShouldEmitUTF8Identifier: false))
                    {
                        AutoFlush = true,
                    };

                    var pending = new Dictionary<Task<string?>, (StreamReader reader, string stream)>
                    {
                        [stdout.ReadLineAsync()] = (stdout, "out"),
                        [stderr.ReadLineAsync()] = (stderr, "err"),
                    };
                    while (pending.Count > 0)
                    {
                        Task<string?> completed = await Task.WhenAny(pending.Keys.ToList());
                        (StreamReader reader, string stream) = pending[completed];
                        pending.Remove(completed);
                        string? line = await completed;
                        if (line == null)
                        {
                            continue; // that stream reached end-of-output.
                        }
                        pending[reader.ReadLineAsync()] = (reader, stream);
                        if (string.IsNullOrWhiteSpace(line)) continue;

                        var entry = new
                        {
                            timestamp = DateTime.UtcNow.ToString("o"),
                            service = serviceName,
                            stream = stream,
                            data = line
                        };

                        string json = JsonSerializer.Serialize(entry);
                        Console.WriteLine($"[{serviceName}:{stream}] {line}");
                        await writer.WriteLineAsync(json);
                    }
                }
                catch (Exception ex)
                {
                    // The service keeps running without a log file; the failure
                    // is reported instead of dying inside an unobserved task.
                    Console.WriteLine($"[ERROR] Log stream {serviceName} failed: {ex.Message}");
                }
            });
        }

        public void StopServices()
        {
            lock (_lock)
            {
                // Stop in exact reverse sequence
                for (int i = _services.Count - 1; i >= 0; i--)
                {
                    var svc = _services[i];
                    try
                    {
                        if (!svc.Process.HasExited)
                        {
                            Console.WriteLine($"[SERVICE] Stopping service: {svc.Config.Name}");
                            svc.Process.Kill(entireProcessTree: true);
                        }
                    }
                    catch (Exception ex)
                    {
                        Console.WriteLine($"[ERROR] Error terminating service {svc.Config.Name}: {ex.Message}");
                    }
                }
                _services.Clear();
            }
        }
    }
}
