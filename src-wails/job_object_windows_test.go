//go:build windows

package main

import (
	"os/exec"
	"testing"
)

// TestProcessContainmentAttachesALiveProcess verifies the assignment path end
// to end: a real child is opened and attached to the job object without error.
func TestProcessContainmentAttachesALiveProcess(t *testing.T) {
	if globalJobHandle == 0 {
		t.Skip("job object unavailable on this machine")
	}
	cmd := exec.Command("cmd", "/c", "exit")
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { _ = cmd.Process.Kill() }()
	if err := ApplyProcessContainmentPostStart(cmd); err != nil {
		t.Fatalf("containment of a live process failed: %v", err)
	}
}

// TestProcessContainmentFailsWithoutAJobObject covers the loud failure that
// used to be swallowed: with no job object the call must report an error
// instead of pretending the child is contained.
func TestProcessContainmentFailsWithoutAJobObject(t *testing.T) {
	saved := globalJobHandle
	globalJobHandle = 0
	defer func() { globalJobHandle = saved }()

	cmd := exec.Command("cmd", "/c", "exit")
	if err := ApplyProcessContainmentPostStart(cmd); err == nil {
		t.Fatal("containment reported success without a job object")
	}
}
