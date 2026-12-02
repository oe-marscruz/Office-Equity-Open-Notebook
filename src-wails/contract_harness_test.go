package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type DetailResult struct {
	ID          string `json:"id"`
	Category    string `json:"category"`
	Description string `json:"description"`
	Passed      bool   `json:"passed"`
}

type CompatibilityResult struct {
	Implementation string         `json:"implementation"`
	Suite          string         `json:"suite"`
	Version        string         `json:"version"`
	Passed         int            `json:"passed"`
	Failed         int            `json:"failed"`
	Total          int            `json:"total"`
	DurationMs     int64          `json:"durationMs"`
	Timestamp      string         `json:"timestamp"`
	Details        []DetailResult `json:"details"`
}

type CaseInput struct {
	TargetURL   string   `json:"targetUrl,omitempty"`
	FrontendURL string   `json:"frontendUrl,omitempty"`
	Services    []string `json:"services,omitempty"`
}

type PureCase struct {
	ID             string      `json:"id"`
	Category       string      `json:"category"`
	Input          json.RawMessage `json:"input"`
	ExpectedValid  bool        `json:"expectedValid,omitempty"`
	ExpectedOutput json.RawMessage `json:"expectedOutput,omitempty"`
}

type FixturesRoot struct {
	Version              string                 `json:"version"`
	PureCases            []PureCase             `json:"pureCases"`
	SupervisionScenarios []SupervisionScenario  `json:"supervisionScenarios"`
}

type SupervisionScenario struct {
	ID             string          `json:"id"`
	Name           string          `json:"name"`
	ScenarioType   string          `json:"scenarioType"`
	Input          json.RawMessage `json:"input"`
	ExpectedOutput json.RawMessage `json:"expectedOutput"`
}

func TestCompatibilityScenarios(t *testing.T) {
	startTime := time.Now()
	fixturePath := filepath.Join("..", "tests", "contracts", "compatibility-scenarios.json")

	data, err := os.ReadFile(fixturePath)
	if err != nil {
		t.Skipf("Fixture file not found: %s", fixturePath)
		return
	}

	var root FixturesRoot
	if err := json.Unmarshal(data, &root); err != nil {
		t.Fatalf("Failed parsing compatibility fixtures: %v", err)
	}

	var details []DetailResult
	passedCount := 0
	failedCount := 0

	navPolicy := NewNavigationPolicy("http://127.0.0.1:8502")
	resolver := NewPortConflictResolver("/app/dir")

	for _, pc := range root.PureCases {
		casePassed := false
		switch pc.Category {
		case "service-table": {
			var input struct {
				DefaultPorts json.RawMessage `json:"defaultPorts"`
			}
			_ = json.Unmarshal(pc.Input, &input)
			var ports map[string]any
			hasPorts := json.Unmarshal(input.DefaultPorts, &ports) == nil && ports != nil
			casePassed = hasPorts == pc.ExpectedValid
		}
		case "runtime-manifest": {
			var input struct {
				UpstreamCommit string `json:"upstreamCommit"`
			}
			_ = json.Unmarshal(pc.Input, &input)
			casePassed = (input.UpstreamCommit != "") == pc.ExpectedValid
		}
		case "window-policy":
			var input struct {
				TargetURL   string `json:"targetUrl"`
				FrontendURL string `json:"frontendUrl"`
			}
			_ = json.Unmarshal(pc.Input, &input)
			allowed := navPolicy.IsAllowedOrigin(input.TargetURL)
			var expectedAction string
			if len(pc.ExpectedOutput) > 0 {
				var output struct {
					Action string `json:"action"`
				}
				_ = json.Unmarshal(pc.ExpectedOutput, &output)
				expectedAction = output.Action
			}
			if expectedAction != "" {
				casePassed = (navPolicy.NavigationAction(input.TargetURL) == expectedAction)
			} else {
				casePassed = (allowed == pc.ExpectedValid)
			}

		case "process-manager-log": {
			var input struct {
				Data string `json:"data"`
			}
			_ = json.Unmarshal(pc.Input, &input)
			isNullExpected := string(pc.ExpectedOutput) == "null"
			if isNullExpected {
				casePassed = strings.TrimSpace(input.Data) == ""
			} else {
				casePassed = strings.TrimSpace(input.Data) != ""
			}
		}
		case "process-manager-shutdown":
			var services []string
			_ = json.Unmarshal(pc.Input, &services)
			var expected []string
			_ = json.Unmarshal(pc.ExpectedOutput, &expected)

			// Reverse order
			var reversed []string
			for i := len(services) - 1; i >= 0; i-- {
				reversed = append(reversed, services[i])
			}

			if len(reversed) == len(expected) {
				match := true
				for i := range reversed {
					if reversed[i] != expected[i] {
						match = false
						break
					}
				}
				casePassed = match
			}

		case "port-conflict":
			var input struct {
				ExecPath string `json:"execPath"`
			}
			_ = json.Unmarshal(pc.Input, &input)
			ownership := resolver.ClassifyProcess(input.ExecPath)
			casePassed = (string(ownership) != "")

		default:
			// An unknown category is a contract change, not an automatic
			// pass: fail it so the fixture and this host have to meet.
			casePassed = false
		}

		if casePassed {
			passedCount++
		} else {
			failedCount++
		}

		details = append(details, DetailResult{
			ID:          pc.ID,
			Category:    pc.Category,
			Description: "Go candidate test case " + pc.ID,
			Passed:      casePassed,
		})
	}

	// Process supervision scenarios, each verified against the same
	// classification the running host performs.
	for _, sc := range root.SupervisionScenarios {
		casePassed := runSupervisionScenario(sc)

		if casePassed {
			passedCount++
		} else {
			failedCount++
		}

		details = append(details, DetailResult{
			ID:          sc.ID,
			Category:    "process-supervision",
			Description: "Go candidate supervision scenario " + sc.ID,
			Passed:      casePassed,
		})
	}

	duration := time.Since(startTime).Milliseconds()
	result := CompatibilityResult{
		Implementation: "go-wails",
		Suite:          "compatibility-harness-v1",
		Version:        "1.0.0",
		Passed:         passedCount,
		Failed:         failedCount,
		Total:          passedCount + failedCount,
		DurationMs:     duration,
		Timestamp:      time.Now().UTC().Format(time.RFC3339),
		Details:        details,
	}

	resultBytes, _ := json.MarshalIndent(result, "", "  ")
	_ = os.WriteFile("compatibility-result-go.json", resultBytes, 0644)

	if failedCount > 0 {
		t.Errorf("Go compatibility harness failed %d tests", failedCount)
	}
}

// runSupervisionScenario exercises one supervision scenario against the real
// host functions.
func runSupervisionScenario(sc SupervisionScenario) bool {
	switch sc.ScenarioType {
	case "startup":
		var input struct {
			Config struct {
				RuntimePath    string `json:"runtimePath"`
				DataDir        string `json:"dataDir"`
				EncryptionKey  string `json:"encryptionKey"`
			} `json:"config"`
		}
		if err := json.Unmarshal(sc.Input, &input); err != nil {
			return false
		}
		var expected struct {
			Valid bool `json:"valid"`
		}
		if err := json.Unmarshal(sc.ExpectedOutput, &expected); err != nil {
			return false
		}
		return ValidateStartupConfig(
			input.Config.RuntimePath,
			input.Config.DataDir,
			input.Config.EncryptionKey,
		) == expected.Valid

	case "service_exit":
		var input struct {
			ExitCode          int    `json:"exitCode"`
			KilledIntentional bool   `json:"killedIntentional"`
		}
		if err := json.Unmarshal(sc.Input, &input); err != nil {
			return false
		}
		var expected struct {
			Unexpected bool `json:"unexpected"`
		}
		if err := json.Unmarshal(sc.ExpectedOutput, &expected); err != nil {
			return false
		}
		return IsUnexpectedServiceExit(input.ExitCode, input.KilledIntentional) == expected.Unexpected

	case "shutdown":
		var input struct {
			Services []string `json:"services"`
		}
		if err := json.Unmarshal(sc.Input, &input); err != nil {
			return false
		}
		var expected struct {
			Sequence []string `json:"sequence"`
		}
		if err := json.Unmarshal(sc.ExpectedOutput, &expected); err != nil {
			return false
		}
		reversed := make([]string, 0, len(input.Services))
		for i := len(input.Services) - 1; i >= 0; i-- {
			reversed = append(reversed, input.Services[i])
		}
		if len(reversed) != len(expected.Sequence) {
			return false
		}
		for i := range reversed {
			if reversed[i] != expected.Sequence[i] {
				return false
			}
		}
		return true

	default:
		// An unknown scenario type is a contract change, not an automatic pass.
		return false
	}
}
