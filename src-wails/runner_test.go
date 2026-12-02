package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestSurrealDbGetsOnlyDatabaseCredentials guards the environment split: the
// provider-API-key encryption key may reach the Python backend, which needs it,
// but never the database server, which does not and would publish it to
// anything able to read that process's environment.
func TestSurrealDbGetsOnlyDatabaseCredentials(t *testing.T) {
	credentialEnv := CredentialEnvironment{
		SurrealUser:     "root",
		SurrealPassword: "db-secret",
		SurrealPass:     "db-secret",
	}
	configs := buildServiceConfigs(
		"runtime",
		filepath.Join("runtime", "backend"),
		filepath.Join("data", "surrealdb", "mydatabase.db"),
		credentialEnv,
		"provider-encryption-key",
	)
	if len(configs) != 4 {
		t.Fatalf("got %d service configs, want 4", len(configs))
	}

	surreal := configs[0]
	if surreal.Name != "surrealdb" {
		t.Fatalf("first service is %q, want surrealdb", surreal.Name)
	}
	if _, leaked := surreal.Env["OPEN_NOTEBOOK_ENCRYPTION_KEY"]; leaked {
		t.Error("surrealdb env carries the provider encryption key")
	}
	if _, leaked := surreal.Env["SURREAL_URL"]; leaked {
		t.Error("surrealdb env carries the backend connection settings")
	}
	for _, key := range []string{"SURREAL_USER", "SURREAL_PASSWORD", "SURREAL_PASS"} {
		if _, ok := surreal.Env[key]; !ok {
			t.Errorf("surrealdb env is missing %s", key)
		}
	}
	if len(surreal.Env) != 3 {
		t.Errorf("surrealdb env has unexpected keys: %v", surreal.Env)
	}

	for _, name := range []string{"api", "worker"} {
		config, ok := configByName(configs, name)
		if !ok {
			t.Fatalf("no %s service config", name)
		}
		if config.Env["OPEN_NOTEBOOK_ENCRYPTION_KEY"] != "provider-encryption-key" {
			t.Errorf("%s env is missing the provider encryption key", name)
		}
		if config.Env["SURREAL_PASSWORD"] != "db-secret" {
			t.Errorf("%s env is missing the database password", name)
		}
	}
}

func configByName(configs []ServiceConfig, name string) (ServiceConfig, bool) {
	for _, config := range configs {
		if config.Name == name {
			return config, true
		}
	}
	return ServiceConfig{}, false
}

// TestStreamLogsToleratesAMissingLogDir covers the failure that used to be
// dropped silently: opening the log file fails, and the stream must still be
// drained without panicking.
func TestStreamLogsToleratesAMissingLogDir(t *testing.T) {
	streamLogs("svc", "out", strings.NewReader("line one\nline two\n"),
		filepath.Join(t.TempDir(), "missing-dir"))
}

func TestStreamLogsWritesJsonLines(t *testing.T) {
	dir := t.TempDir()
	streamLogs("svc", "out", strings.NewReader("line one\nline two\n"), dir)

	data, err := os.ReadFile(filepath.Join(dir, "svc.log"))
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(strings.TrimSpace(string(data)), "\n")
	if len(lines) != 2 {
		t.Fatalf("got %d log lines, want 2: %q", len(lines), string(data))
	}
	for _, line := range lines {
		var entry map[string]string
		if err := json.Unmarshal([]byte(line), &entry); err != nil {
			t.Fatalf("log line is not JSON: %v", err)
		}
		if entry["service"] != "svc" || entry["stream"] != "out" || entry["data"] == "" {
			t.Fatalf("log entry is incomplete: %v", entry)
		}
	}
}

func TestValidateStartupConfigFailsFastOnEmptyFields(t *testing.T) {
	if !ValidateStartupConfig("runtime", "data", "key") {
		t.Error("a complete startup config was rejected")
	}
	for _, config := range [][3]string{
		{"", "data", "key"},
		{"runtime", "", "key"},
		{"runtime", "data", ""},
	} {
		if ValidateStartupConfig(config[0], config[1], config[2]) {
			t.Errorf("config with empty %q field was accepted", config)
		}
	}
}

func TestIsUnexpectedServiceExitClassification(t *testing.T) {
	if IsUnexpectedServiceExit(0, false) {
		t.Error("a clean exit was classified as unexpected")
	}
	if !IsUnexpectedServiceExit(1, false) {
		t.Error("a crash exit was classified as expected")
	}
	if IsUnexpectedServiceExit(15, true) {
		t.Error("an intentional kill was classified as unexpected")
	}
}
