using System;
using System.Diagnostics;
using System.Runtime.InteropServices;

namespace OfficeEquityOpenNotebook
{
    public static class JobObjectNative
    {
        private const int JobObjectExtendedLimitInformation = 9;
        private const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x2000;

        [StructLayout(LayoutKind.Sequential)]
        public struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string? lpName);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetInformationJobObject(
            IntPtr hJob,
            int JobObjectInfoClass,
            ref JOBOBJECT_EXTENDED_LIMIT_INFORMATION lpJobObjectInfo,
            int cbJobObjectInfoLength);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr hObject);

        private static readonly IntPtr s_jobHandle;

        static JobObjectNative()
        {
            if (RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
            {
                s_jobHandle = CreateJobObject(IntPtr.Zero, null);
                if (s_jobHandle != IntPtr.Zero)
                {
                    var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION
                    {
                        BasicLimitInformation = new JOBOBJECT_BASIC_LIMIT_INFORMATION
                        {
                            LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                        }
                    };

                    int length = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
                    if (!SetInformationJobObject(s_jobHandle, JobObjectExtendedLimitInformation, ref info, length))
                    {
                        // A job object without KILL_ON_JOB_CLOSE contains
                        // nothing, so it is discarded instead of pretending to
                        // supervise. ApplyProcessContainment reports the loss.
                        CloseHandle(s_jobHandle);
                        s_jobHandle = IntPtr.Zero;
                    }
                }
            }
        }

        /// <summary>
        /// Attaches a started process to the kill-on-close job object.
        ///
        /// Failure is thrown to the caller rather than logged and swallowed: a
        /// child that escapes the job object outlives the app and keeps its
        /// port bound.
        /// </summary>
        public static void ApplyProcessContainment(Process process)
        {
            if (!RuntimeInformation.IsOSPlatform(OSPlatform.Windows))
            {
                return;
            }
            if (s_jobHandle == IntPtr.Zero)
            {
                throw new InvalidOperationException(
                    "Process containment unavailable: the job object could not be created or configured.");
            }
            if (process.HasExited)
            {
                // Nothing left to contain.
                return;
            }
            if (!AssignProcessToJobObject(s_jobHandle, process.Handle))
            {
                throw new InvalidOperationException(
                    $"Could not assign process {process.Id} to the job object (Win32 error {Marshal.GetLastWin32Error()}).");
            }
        }
    }
}
