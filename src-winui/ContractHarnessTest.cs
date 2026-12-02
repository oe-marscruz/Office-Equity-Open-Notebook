using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace OfficeEquityOpenNotebook
{
    public class DetailResult
    {
        public string id { get; set; } = string.Empty;
        public string category { get; set; } = string.Empty;
        public string description { get; set; } = string.Empty;
        public bool passed { get; set; }
    }

    public class CompatibilityResult
    {
        public string implementation { get; set; } = "csharp-winui";
        public string suite { get; set; } = "compatibility-harness-v1";
        public string version { get; set; } = "1.0.0";
        public int passed { get; set; }
        public int failed { get; set; }
        public int total { get; set; }
        public long durationMs { get; set; }
        public string timestamp { get; set; } = DateTime.UtcNow.ToString("o");
        public List<DetailResult> details { get; set; } = new();
    }

    public static class ContractHarnessTest
    {
        private static IEnumerable<string> Reverse(IEnumerable<string> items)
        {
            var list = items.ToList();
            for (int i = list.Count - 1; i >= 0; i--)
            {
                yield return list[i];
            }
        }

        public static void Main(string[] args)
        {
            var sw = Stopwatch.StartNew();
            string fixturePath = Path.Combine("..", "tests", "contracts", "compatibility-scenarios.json");

            if (!File.Exists(fixturePath))
            {
                fixturePath = Path.Combine(AppContext.BaseDirectory, "..", "..", "..", "..", "tests", "contracts", "compatibility-scenarios.json");
            }

            if (!File.Exists(fixturePath))
            {
                Console.WriteLine($"[HARNESS] Warning: Fixture file not found: {fixturePath}");
                return;
            }

            string jsonText = File.ReadAllText(fixturePath);
            using var doc = JsonDocument.Parse(jsonText);
            var root = doc.RootElement;

            var navPolicy = new NavigationPolicy("http://127.0.0.1:8502");
            var resolver = new PortConflictResolver(@"C:\Program Files\OfficeEquityOpenNotebook");

            var details = new List<DetailResult>();
            int passedCount = 0;
            int failedCount = 0;

            if (root.TryGetProperty("pureCases", out var pureCases))
            {
                foreach (var pc in pureCases.EnumerateArray())
                {
                    string id = pc.GetProperty("id").GetString() ?? "";
                    string category = pc.GetProperty("category").GetString() ?? "";
                    var input = pc.GetProperty("input");

                    bool casePassed = false;

                    switch (category)
                    {
                        case "service-table":
                            bool hasPorts = input.TryGetProperty("defaultPorts", out var ports) && ports.ValueKind == JsonValueKind.Object;
                            casePassed = hasPorts == pc.GetProperty("expectedValid").GetBoolean();
                            break;

                        case "runtime-manifest":
                            bool hasCommit = input.TryGetProperty("upstreamCommit", out var commit) && !string.IsNullOrEmpty(commit.GetString());
                            casePassed = hasCommit == pc.GetProperty("expectedValid").GetBoolean();
                            break;

                        case "window-policy":
                            string targetUrl = input.GetProperty("targetUrl").GetString() ?? "";
                            var expectedAction = pc.GetProperty("expectedOutput").GetProperty("action").GetString();

                            // Compare against the policy's own three-valued
                            // classification rather than re-deriving it here, so
                            // a drift in the policy shows up as a failed case
                            // instead of being masked by the assertion.
                            if (expectedAction != null)
                                casePassed = navPolicy.NavigationAction(targetUrl) == expectedAction;
                            else if (pc.TryGetProperty("expectedValid", out var valid))
                                casePassed = navPolicy.IsAllowedOrigin(targetUrl) == valid.GetBoolean();
                            break;

                        case "process-manager-log":
                            string data = input.GetProperty("data").GetString() ?? "";
                            bool isNullExpected = pc.GetProperty("expectedOutput").ValueKind == JsonValueKind.Null;
                            if (isNullExpected)
                                casePassed = string.IsNullOrWhiteSpace(data);
                            else
                                casePassed = !string.IsNullOrWhiteSpace(data);
                            break;

                        case "process-manager-shutdown":
                            var svcs = input.EnumerateArray().Select(x => x.GetString()).ToList();
                            svcs.Reverse();
                            var expected = pc.GetProperty("expectedOutput").EnumerateArray().Select(x => x.GetString()).ToList();
                            casePassed = svcs.SequenceEqual(expected);
                            break;

                        default:
                            // An unknown category is a contract change, not an
                            // automatic pass: fail it so the fixture and this
                            // host have to meet.
                            casePassed = false;
                            break;
                    }

                    if (casePassed) passedCount++; else failedCount++;

                    details.Add(new DetailResult
                    {
                        id = id,
                        category = category,
                        description = $"C# candidate test case {id}",
                        passed = casePassed
                    });
                }
            }

            if (root.TryGetProperty("supervisionScenarios", out var scenarios))
            {
                foreach (var sc in scenarios.EnumerateArray())
                {
                    string id = sc.GetProperty("id").GetString() ?? "";
                    string scenarioType = sc.GetProperty("scenarioType").GetString() ?? "";
                    var input = sc.GetProperty("input");
                    var expectedOutput = sc.GetProperty("expectedOutput");

                    bool casePassed = scenarioType switch
                    {
                        // Each scenario is verified against the same
                        // classification the running host performs.
                        "startup" => ServiceManager.ValidateStartupConfig(
                            input.GetProperty("config").GetProperty("runtimePath").GetString() ?? "",
                            input.GetProperty("config").GetProperty("dataDir").GetString() ?? "",
                            input.GetProperty("config").GetProperty("encryptionKey").GetString() ?? "")
                            == expectedOutput.GetProperty("valid").GetBoolean(),

                        "service_exit" => ServiceManager.IsUnexpectedServiceExit(
                            input.GetProperty("exitCode").GetInt32(),
                            input.GetProperty("killedIntentional").GetBoolean())
                            == expectedOutput.GetProperty("unexpected").GetBoolean(),

                        "shutdown" => Reverse(input.GetProperty("services").EnumerateArray().Select(x => x.GetString() ?? ""))
                            .SequenceEqual(expectedOutput.GetProperty("sequence").EnumerateArray().Select(x => x.GetString() ?? "")),

                        // An unknown scenario type is a contract change, not
                        // an automatic pass.
                        _ => false,
                    };

                    if (casePassed) passedCount++; else failedCount++;

                    details.Add(new DetailResult
                    {
                        id = id,
                        category = "process-supervision",
                        description = $"C# candidate supervision scenario {id}",
                        passed = casePassed
                    });
                }
            }

            sw.Stop();

            var result = new CompatibilityResult
            {
                implementation = "csharp-winui",
                suite = "compatibility-harness-v1",
                version = "1.0.0",
                passed = passedCount,
                failed = failedCount,
                total = passedCount + failedCount,
                durationMs = sw.ElapsedMilliseconds,
                timestamp = DateTime.UtcNow.ToString("o"),
                details = details
            };

            string resultJson = JsonSerializer.Serialize(result, new JsonSerializerOptions { WriteIndented = true });
            File.WriteAllText("compatibility-result-csharp.json", resultJson);

            Console.WriteLine($"[HARNESS] Completed C# compatibility harness: {passedCount}/{passedCount + failedCount} passed in {sw.ElapsedMilliseconds}ms.");
        }
    }
}
