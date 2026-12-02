using System.Collections.Generic;
using System.IO;

namespace OfficeEquityOpenNotebook
{
    public class ServiceConfig
    {
        public string Name { get; set; } = string.Empty;
        public string Executable { get; set; } = string.Empty;
        public List<string> Args { get; set; } = new();
        public string Cwd { get; set; } = string.Empty;
        public Dictionary<string, string> Env { get; set; } = new();
        public int ReadinessPort { get; set; }
        public int TimeoutSec { get; set; } = 30;
    }

    internal static class ServiceConfiguration
    {
        internal static ServiceConfig[] Create(
            string runtimePath,
            string surrealDbFile,
            CredentialEnvironment credentialEnv,
            string encryptionKey)
        {
            string backendPath = Path.Combine(runtimePath, "backend");
            string pythonPath = Path.Combine(runtimePath, "python", "python.exe");

            // SurrealDB receives only the database credentials: the
            // provider-API-key encryption key and the backend's Surreal
            // connection settings are none of its business, and handing them
            // over would publish them to every process able to read the
            // database server's environment.
            var dbEnv = credentialEnv.AsPairs();

            var backendEnv = credentialEnv.AsPairs();
            backendEnv["OPEN_NOTEBOOK_ENCRYPTION_KEY"] = encryptionKey;
            backendEnv["SURREAL_URL"] = "ws://127.0.0.1:8000/rpc";
            backendEnv["SURREAL_NAMESPACE"] = "open_notebook";
            backendEnv["SURREAL_DATABASE"] = "open_notebook";

            return new[]
            {
                new ServiceConfig
                {
                    Name = "surrealdb",
                    Executable = Path.Combine(runtimePath, "surreal", "surreal.exe"),
                    Args = new List<string> { "start", "--log", "info", "--bind", "127.0.0.1:8000", $"rocksdb:{surrealDbFile}" },
                    Cwd = runtimePath,
                    Env = dbEnv,
                    ReadinessPort = 8000,
                    TimeoutSec = 60
                },
                new ServiceConfig
                {
                    Name = "api",
                    Executable = pythonPath,
                    Args = new List<string> { "-m", "uvicorn", "api.main:app", "--host", "127.0.0.1", "--port", "5055" },
                    Cwd = backendPath,
                    Env = backendEnv,
                    ReadinessPort = 5055,
                    TimeoutSec = 120
                },
                new ServiceConfig
                {
                    Name = "worker",
                    Executable = pythonPath,
                    Args = new List<string> { "-m", "surreal_commands.cli.worker", "--import-modules", "commands", "--max-tasks", "2" },
                    Cwd = backendPath,
                    Env = backendEnv,
                    ReadinessPort = 0, // No TCP readiness check
                    TimeoutSec = 30
                },
                new ServiceConfig
                {
                    Name = "frontend",
                    Executable = Path.Combine(runtimePath, "node", "node.exe"),
                    Args = new List<string> { "server.js" },
                    Cwd = Path.Combine(runtimePath, "frontend"),
                    Env = new Dictionary<string, string>
                    {
                        { "PORT", "8502" },
                        { "HOSTNAME", "127.0.0.1" },
                        { "INTERNAL_API_URL", "http://127.0.0.1:5055" }
                    },
                    ReadinessPort = 8502,
                    TimeoutSec = 120
                }
            };
        }
    }
}
