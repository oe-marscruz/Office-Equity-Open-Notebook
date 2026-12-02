//go:build windows

package main

import (
	"errors"
	"fmt"
	"os/exec"
	"syscall"
	"unsafe"

	"golang.org/x/sys/windows"
)

var (
	kernel32                     = windows.NewLazySystemDLL("kernel32.dll")
	procCreateJobObjectW         = kernel32.NewProc("CreateJobObjectW")
	procSetInformationJobObject  = kernel32.NewProc("SetInformationJobObject")
	procAssignProcessToJobObject = kernel32.NewProc("AssignProcessToJobObject")
)

const (
	JobObjectExtendedLimitInformation = 9
	JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000
)

type JOBOBJECT_BASIC_LIMIT_INFORMATION struct {
	PerProcessUserTimeLimit int64
	PerJobUserTimeLimit     int64
	LimitFlags              uint32
	MinimumWorkingSetSize   uintptr
	MaximumWorkingSetSize   uintptr
	ActiveProcessLimit      uint32
	Affinity                uintptr
	PriorityClass           uint32
	SchedulingClass         uint32
}

type IO_COUNTERS struct {
	ReadOperationCount  uint64
	WriteOperationCount uint64
	OtherOperationCount uint64
	ReadTransferCount   uint64
	WriteTransferCount  uint64
	OtherTransferCount  uint64
}

type JOBOBJECT_EXTENDED_LIMIT_INFORMATION struct {
	BasicLimitInformation JOBOBJECT_BASIC_LIMIT_INFORMATION
	IoInfo                IO_COUNTERS
	ProcessMemoryLimit    uintptr
	JobMemoryLimit        uintptr
	PeakProcessMemoryUsed uintptr
	PeakJobMemoryUsed     uintptr
}

var globalJobHandle windows.Handle

func init() {
	hJob, _, _ := procCreateJobObjectW.Call(0, 0)
	if hJob == 0 {
		// ApplyProcessContainmentPostStart reports the missing job object.
		return
	}
	var info JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE

	r1, _, _ := procSetInformationJobObject.Call(
		uintptr(hJob),
		uintptr(JobObjectExtendedLimitInformation),
		uintptr(unsafe.Pointer(&info)),
		uintptr(unsafe.Sizeof(info)),
	)
	if r1 == 0 {
		// A job object without KILL_ON_JOB_CLOSE contains nothing, so it is
		// discarded instead of pretending to supervise.
		windows.CloseHandle(windows.Handle(hJob))
		return
	}
	globalJobHandle = windows.Handle(hJob)
}

// ApplyProcessContainmentPreStart configures pre-launch attributes.
func ApplyProcessContainmentPreStart(cmd *exec.Cmd) {
	if cmd.SysProcAttr == nil {
		cmd.SysProcAttr = &syscall.SysProcAttr{}
	}
}

// ApplyProcessContainmentPostStart attaches the spawned process to the Windows
// Job Object.
//
// Failure is reported to the caller rather than logged and swallowed: a child
// that escapes the job object outlives the app and keeps its port bound.
func ApplyProcessContainmentPostStart(cmd *exec.Cmd) error {
	if globalJobHandle == 0 {
		return errors.New("process containment unavailable: the job object could not be created or configured")
	}
	if cmd.Process == nil {
		return errors.New("process containment unavailable: the service has no process to attach")
	}
	hProc, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(cmd.Process.Pid))
	if err != nil {
		return fmt.Errorf("could not open service PID %d for containment: %w", cmd.Process.Pid, err)
	}
	defer windows.CloseHandle(hProc)
	r1, _, callErr := procAssignProcessToJobObject.Call(uintptr(globalJobHandle), uintptr(hProc))
	if r1 == 0 {
		return fmt.Errorf("could not assign PID %d to the job object: %w", cmd.Process.Pid, callErr)
	}
	return nil
}
