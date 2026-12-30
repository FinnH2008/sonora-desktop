using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace Sonora.Burner
{
    /// Liest eine Ton-CD so, wie Windows sie jedem Programm anbietet. Lässt
    /// sich eine Stelle nicht lesen, ist Schluss: Umgangen wird nichts.
    internal sealed class AudioDisc : IDisposable
    {
        public const int SectorSize = 2352;
        private const uint GenericRead = 0x80000000;
        private const uint ShareReadWrite = 3;
        private const uint OpenExisting = 3;
        private const uint ReadTocEx = 0x00024054;
        private const uint RawRead = 0x0002403E;
        private const int CdDa = 2;
        /// So viele Sektoren nimmt jedes Laufwerk in einem Zug.
        private const int Chunk = 24;
        private const int Attempts = 6;

        [StructLayout(LayoutKind.Sequential)]
        private struct RawReadInfo
        {
            public long DiskOffset;
            public uint SectorCount;
            public int TrackMode;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool DeviceIoControl(SafeFileHandle device, uint code, byte[] input, int inputSize, byte[] output, int outputSize, out int returned, IntPtr overlapped);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool DeviceIoControl(SafeFileHandle device, uint code, ref RawReadInfo input, int inputSize, byte[] output, int outputSize, out int returned, IntPtr overlapped);

        private readonly SafeFileHandle device;
        public readonly string Letter;

        private AudioDisc(SafeFileHandle device, string letter)
        {
            this.device = device;
            Letter = letter;
        }

        public void Dispose()
        {
            device.Dispose();
        }

        /// Öffnet das Laufwerk mit diesem Buchstaben, ohne Angabe das erste,
        /// in dem eine CD mit Ton liegt.
        public static AudioDisc Open(string letter)
        {
            foreach (DriveInfo drive in DriveInfo.GetDrives())
            {
                if (drive.DriveType != DriveType.CDRom) continue;
                string name = drive.Name.TrimEnd('\\');
                if (!string.IsNullOrEmpty(letter) && !string.Equals(letter, name, StringComparison.OrdinalIgnoreCase)) continue;
                var handle = CreateFile(@"\\.\" + name, GenericRead, ShareReadWrite, IntPtr.Zero, OpenExisting, 0, IntPtr.Zero);
                if (handle.IsInvalid) continue;
                var disc = new AudioDisc(handle, name);
                List<Dictionary<string, object>> tracks;
                int leadOut;
                if (disc.TryReadToc(out tracks, out leadOut) && tracks.Exists(track => (bool)track["audio"])) return disc;
                disc.Dispose();
            }
            throw new BurnException("no-audio", "Keine Ton-CD gefunden.");
        }

        private bool TryReadToc(out List<Dictionary<string, object>> tracks, out int leadOut)
        {
            tracks = new List<Dictionary<string, object>>();
            leadOut = 0;
            var toc = new byte[4 + 100 * 8];
            int got;
            if (!DeviceIoControl(device, ReadTocEx, new byte[] { 0, 0, 0, 0 }, 4, toc, toc.Length, out got, IntPtr.Zero)) return false;
            int length = toc[0] << 8 | toc[1];
            for (int at = 4; at + 8 <= Math.Min(got, length + 2); at += 8)
            {
                int number = toc[at + 2];
                int start = toc[at + 4] << 24 | toc[at + 5] << 16 | toc[at + 6] << 8 | toc[at + 7];
                if (number == 0xAA)
                {
                    leadOut = start;
                    continue;
                }
                var track = new Dictionary<string, object>();
                track["number"] = number;
                track["start"] = start;
                track["audio"] = (toc[at + 1] & 0x04) == 0;
                tracks.Add(track);
            }
            return tracks.Count > 0 && leadOut > 0;
        }

        public Dictionary<string, object> Toc()
        {
            List<Dictionary<string, object>> tracks;
            int leadOut;
            if (!TryReadToc(out tracks, out leadOut)) throw new BurnException("unreadable", "Inhaltsverzeichnis nicht lesbar.");
            var toc = new Dictionary<string, object>();
            toc["drive"] = Letter;
            toc["tracks"] = tracks;
            toc["leadOut"] = leadOut;
            toc["text"] = Convert.ToBase64String(ReadCdText());
            return toc;
        }

        /// Die CD-Text-Päckchen, wie sie auf der Scheibe stehen; leer, wenn
        /// keine da sind oder das Laufwerk sie nicht liest.
        private byte[] ReadCdText()
        {
            var answer = new byte[4 + 2048 * 18];
            int got;
            if (!DeviceIoControl(device, ReadTocEx, new byte[] { 5, 0, 0, 0 }, 4, answer, answer.Length, out got, IntPtr.Zero)) return new byte[0];
            int length = Math.Min((answer[0] << 8 | answer[1]) - 2, got - 4);
            if (length <= 0) return new byte[0];
            var packs = new byte[length];
            Array.Copy(answer, 4, packs, 0, length);
            return packs;
        }

        /// Schreibt die Sektoren als rohen Ton in eine Datei. `careful` liest
        /// jede Stelle, bis zweimal nacheinander dasselbe kommt.
        public void Read(int start, int sectors, string file, bool careful, Func<bool> isCancelled, Action<double> report)
        {
            using (var output = new FileStream(file, FileMode.Create, FileAccess.Write))
            {
                for (int done = 0; done < sectors; done += Chunk)
                {
                    if (isCancelled()) throw new BurnException("cancelled", "");
                    int count = Math.Min(Chunk, sectors - done);
                    byte[] data = careful ? ReadTwice(start + done, count) : ReadOnce(start + done, count);
                    output.Write(data, 0, data.Length);
                    report((double)(done + count) / sectors);
                }
            }
        }

        private byte[] ReadTwice(int start, int count)
        {
            byte[] before = ReadOnce(start, count);
            for (int attempt = 0; attempt < Attempts; attempt++)
            {
                byte[] again = ReadOnce(start, count);
                if (Same(before, again)) return again;
                before = again;
            }
            throw new BurnException("unstable", "Eine Stelle liest sich jedes Mal anders.");
        }

        private static bool Same(byte[] first, byte[] second)
        {
            for (int at = 0; at < first.Length; at++)
                if (first[at] != second[at]) return false;
            return true;
        }

        private byte[] ReadOnce(int start, int count)
        {
            var info = new RawReadInfo();
            // Windows rechnet die Stelle in Datensektoren zu 2048 Byte.
            info.DiskOffset = start * 2048L;
            info.SectorCount = (uint)count;
            info.TrackMode = CdDa;
            var data = new byte[count * SectorSize];
            for (int attempt = 0; attempt < 3; attempt++)
            {
                int got;
                if (DeviceIoControl(device, RawRead, ref info, Marshal.SizeOf(info), data, data.Length, out got, IntPtr.Zero) && got == data.Length) return data;
            }
            throw new BurnException("unreadable", "Sektor " + start + " ist nicht lesbar.");
        }
    }
}
