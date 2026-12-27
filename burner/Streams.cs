using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using STATSTG = System.Runtime.InteropServices.ComTypes.STATSTG;

namespace Sonora.Burner
{
    /// Ein Strom, aus dem Windows nur liest. Alles andere lehnt er ab.
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public abstract class ReadStream : IStream
    {
        private const int StreamType = 2;
        private const int NotImplemented = unchecked((int)0x80004001);

        protected long Position;

        protected abstract long Size { get; }

        /// Füllt den Anfang von `buffer` ab `Position` und nennt die Menge.
        protected abstract int Fill(byte[] buffer, int count);

        public void Read(byte[] buffer, int count, IntPtr read)
        {
            count = (int)Math.Min(count, Math.Max(0, Size - Position));
            int filled = count > 0 ? Fill(buffer, count) : 0;
            Position += filled;
            if (read != IntPtr.Zero) Marshal.WriteInt32(read, filled);
        }

        public virtual void Seek(long offset, int origin, IntPtr position)
        {
            if (origin == 0) Position = offset;
            else if (origin == 1) Position += offset;
            else Position = Size + offset;
            if (position != IntPtr.Zero) Marshal.WriteInt64(position, Position);
        }

        public void Stat(out STATSTG stat, int flags)
        {
            stat = new STATSTG();
            stat.type = StreamType;
            stat.cbSize = Size;
        }

        public void Commit(int flags) { }

        public void Revert() { }

        public void Write(byte[] buffer, int count, IntPtr written) { throw Refused(); }

        public void SetSize(long size) { throw Refused(); }

        public void CopyTo(IStream target, long count, IntPtr read, IntPtr written) { throw Refused(); }

        public void LockRegion(long offset, long count, int type) { throw Refused(); }

        public void UnlockRegion(long offset, long count, int type) { throw Refused(); }

        public void Clone(out IStream copy) { throw Refused(); }

        private static Exception Refused()
        {
            return new COMException("Dieser Strom ist nur zum Lesen da.", NotImplemented);
        }
    }

    /// Ein Titel: ein Stück aus der einen langen Tondatei der CD.
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class FilePart : ReadStream
    {
        private readonly FileStream file;
        private readonly long start;
        private readonly long length;

        public FilePart(FileStream file, long start, long length)
        {
            this.file = file;
            this.start = start;
            this.length = length;
        }

        protected override long Size { get { return length; } }

        protected override int Fill(byte[] buffer, int count)
        {
            lock (file)
            {
                file.Position = start + Position;
                int filled = 0;
                while (filled < count)
                {
                    int got = file.Read(buffer, filled, count - filled);
                    if (got == 0) break;
                    filled += got;
                }
                return filled;
            }
        }
    }

    /// Reicht ein fertiges Abbild an den Brenner weiter und zählt dabei mit.
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public class CountedStream : ReadStream
    {
        private readonly IStream source;
        private readonly long size;
        private readonly Action<long, long> onRead;

        public CountedStream(IStream source, Action<long, long> onRead)
        {
            this.source = source;
            this.onRead = onRead;
            STATSTG stat;
            source.Stat(out stat, 1);
            size = stat.cbSize;
        }

        protected override long Size { get { return size; } }

        protected override int Fill(byte[] buffer, int count)
        {
            IntPtr read = Marshal.AllocCoTaskMem(4);
            try
            {
                Marshal.WriteInt32(read, 0);
                source.Read(buffer, count, read);
                int filled = Marshal.ReadInt32(read);
                onRead(Position + filled, size);
                return filled;
            }
            finally
            {
                Marshal.FreeCoTaskMem(read);
            }
        }

        public override void Seek(long offset, int origin, IntPtr position)
        {
            base.Seek(offset, origin, position);
            source.Seek(Position, 0, IntPtr.Zero);
        }
    }

    /// Schreibt CD-Text in den Vorspann: Titel und Künstler, die ein Autoradio
    /// anzeigt. Die Angaben liegen neben dem Ton in den Bits R bis W, vier
    /// Päckchen zu 18 Byte je Sektor, und wiederholen sich bis zum Ende.
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class TitledStream : CountedStream
    {
        public const int SectorSize = 2448;
        private const int SoundSize = 2352;
        private const int SymbolsPerSector = 96;

        private readonly byte[] symbols;
        private readonly long leadInBytes;

        public TitledStream(IStream source, byte[] packs, int leadInSectors, Action<long, long> onRead)
            : base(source, onRead)
        {
            leadInBytes = (long)leadInSectors * SectorSize;
            symbols = new byte[packs.Length / 3 * 4];
            for (int from = 0, to = 0; from + 2 < packs.Length; from += 3, to += 4)
            {
                int bits = packs[from] << 16 | packs[from + 1] << 8 | packs[from + 2];
                symbols[to] = (byte)(bits >> 18 & 0x3f);
                symbols[to + 1] = (byte)(bits >> 12 & 0x3f);
                symbols[to + 2] = (byte)(bits >> 6 & 0x3f);
                symbols[to + 3] = (byte)(bits & 0x3f);
            }
        }

        protected override int Fill(byte[] buffer, int count)
        {
            long start = Position;
            int filled = base.Fill(buffer, count);
            long end = Math.Min(start + filled, leadInBytes);
            for (long at = start; at < end; at++)
            {
                int inSector = (int)(at % SectorSize);
                if (inSector < SoundSize)
                {
                    at += SoundSize - inSector - 1;
                    continue;
                }
                long symbol = at / SectorSize * SymbolsPerSector + inSector - SoundSize;
                int index = (int)(at - start);
                buffer[index] = (byte)(buffer[index] & 0xc0 | symbols[symbol % symbols.Length]);
            }
            return filled;
        }
    }
}
