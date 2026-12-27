using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

namespace Sonora.Burner
{
    /// Brennt eine CD. Es läuft immer nur ein Vorgang.
    internal sealed class DiscBurner
    {
        private const int SectorSize = 2352;
        private const int SoundSector = 0;
        private const int SubcodePqOnly = 1;
        private const int SubcodeRaw = 3;
        /// Das Abbild beginnt bei 95:00:00, der Ton bei 100:00:00.
        private const int LeadInSectors = 5 * 60 * Imapi.SectorsPerSecond;
        private const int Pregap = 2 * Imapi.SectorsPerSecond;
        private const int PqSectorSize = SectorSize + 16;
        private const int IsoAndJoliet = 3;

        private readonly Action<string, double> report;
        private readonly object gate = new object();
        private dynamic active;
        private bool isCancelled;

        public DiscBurner(Action<string, double> report)
        {
            this.report = report;
        }

        /// Aus einem anderen Faden: bricht das laufende Schreiben ab.
        public void Cancel()
        {
            lock (gate)
            {
                isCancelled = true;
                if (active == null) return;
                try { active.CancelWrite(); }
                catch (COMException) { }
            }
        }

        /// Brennt den Ton lückenlos, wenn das Laufwerk es kann. Gibt zurück, ob
        /// zwischen den Titeln Pausen entstanden sind.
        public bool BurnSound(string drive, string pcm, int[] tracks, string textFile, int speed)
        {
            dynamic recorder = Imapi.Open(drive);
            dynamic format = Imapi.Create("IMAPI2.MsftDiscFormat2RawCD");
            bool inOneGo;
            try
            {
                inOneGo = format.IsRecorderSupported(recorder) && format.IsCurrentMediaSupported(recorder);
            }
            finally
            {
                Imapi.Release(format);
                Imapi.Release(recorder);
            }
            if (inOneGo) BurnInOneGo(drive, pcm, tracks, textFile, speed);
            else BurnTrackByTrack(drive, pcm, tracks, speed);
            return !inOneGo;
        }

        /// Ältere Laufwerke setzen nach jedem Titel neu an und lassen dabei
        /// zwei Sekunden Stille.
        private void BurnTrackByTrack(string drive, string pcm, int[] tracks, int speed)
        {
            dynamic recorder = Imapi.Open(drive);
            dynamic format = Imapi.Format("IMAPI2.MsftDiscFormat2TrackAtOnce", recorder);
            var file = new FileStream(pcm, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 20);
            bool isPrepared = false;
            try
            {
                report("prepare", 0);
                format.PrepareMedia();
                isPrepared = true;
                SetSpeed(format, speed);
                long sound = tracks.Sum(sectors => (long)sectors);
                long start = 0;
                foreach (int sectors in tracks)
                {
                    long before = start;
                    var stream = new CountedStream(
                        new FilePart(file, start * SectorSize, (long)sectors * SectorSize),
                        (done, total) => report("write", (double)(before + done / SectorSize) / sound));
                    Run(format, new Action(() => format.AddAudioTrack(stream)));
                    start += sectors;
                }
                report("finish", 1);
                format.ReleaseMedia();
                isPrepared = false;
            }
            finally
            {
                if (isPrepared)
                {
                    try { format.ReleaseMedia(); }
                    catch (COMException) { }
                }
                file.Dispose();
                Imapi.Release(format);
                Imapi.Release(recorder);
            }
        }

        /// Alle Titel in einem Zug, ohne Pause dazwischen.
        private void BurnInOneGo(string drive, string pcm, int[] tracks, string textFile, int speed)
        {
            dynamic recorder = Imapi.Open(drive);
            dynamic creator = Imapi.Create("IMAPI2.MsftRawCDImageCreator");
            dynamic format = Imapi.Format("IMAPI2.MsftDiscFormat2RawCD", recorder);
            var file = new FileStream(pcm, FileMode.Open, FileAccess.Read, FileShare.Read, 1 << 20);
            bool isPrepared = false;
            try
            {
                report("prepare", 0);
                format.PrepareMedia();
                isPrepared = true;
                int[] supported = Imapi.Numbers(format.SupportedSectorTypes);
                bool hasText = textFile != null && supported.Contains(SubcodeRaw);
                int type = hasText || !supported.Contains(SubcodePqOnly) ? supported.Max() : SubcodePqOnly;
                format.RequestedSectorType = type;
                SetSpeed(format, speed);

                creator.ResultingImageType = type;
                creator.DisableGaplessAudio = false;
                long start = 0;
                foreach (int sectors in tracks)
                {
                    long length = (long)sectors * SectorSize;
                    creator.AddTrack(SoundSector, new FilePart(file, start, length));
                    start += length;
                }
                var image = (IStream)creator.CreateResultImage();
                long sound = start / SectorSize;
                int size = type == SubcodePqOnly ? PqSectorSize : TitledStream.SectorSize;
                Action<long, long> count = (done, total) => Count(done / size - LeadInSectors - Pregap, sound);
                CountedStream stream = hasText
                    ? new TitledStream(image, File.ReadAllBytes(textFile), LeadInSectors, count)
                    : new CountedStream(image, count);
                Run(format, new Action(() => format.WriteMedia(stream)));
            }
            finally
            {
                if (isPrepared)
                {
                    try { format.ReleaseMedia(); }
                    catch (COMException) { }
                }
                file.Dispose();
                Imapi.Release(format);
                Imapi.Release(creator);
                Imapi.Release(recorder);
            }
        }

        /// Ein Ordner mit MP3-Dateien als Daten-CD.
        public void BurnFiles(string drive, string folder, string label)
        {
            dynamic recorder = Imapi.Open(drive);
            dynamic image = Imapi.Create("IMAPI2FS.MsftFileSystemImage");
            dynamic format = Imapi.Format("IMAPI2.MsftDiscFormat2Data", recorder);
            try
            {
                report("prepare", 0);
                image.ChooseImageDefaults(recorder);
                image.FileSystemsToCreate = IsoAndJoliet;
                image.VolumeName = label;
                image.Root.AddTree(folder, false);
                dynamic result = image.CreateResultImage();
                format.ForceMediaToBeClosed = true;
                var stream = new CountedStream((IStream)result.ImageStream, Count);
                Run(format, new Action(() => format.Write(stream)));
            }
            finally
            {
                Imapi.Release(format);
                Imapi.Release(image);
                Imapi.Release(recorder);
            }
        }

        /// Macht eine wiederbeschreibbare CD wieder leer.
        public void Erase(string drive)
        {
            dynamic recorder = Imapi.Open(drive);
            dynamic format = Imapi.Format("IMAPI2.MsftDiscFormat2Erase", recorder);
            try
            {
                report("erase", 0);
                format.FullErase = false;
                format.EraseMedia();
            }
            finally
            {
                Imapi.Release(format);
                Imapi.Release(recorder);
            }
        }

        public static void Eject(string drive)
        {
            dynamic recorder = Imapi.Open(drive);
            try { recorder.EjectMedia(); }
            finally { Imapi.Release(recorder); }
        }

        private void Run(dynamic format, Action write)
        {
            lock (gate)
            {
                if (isCancelled) throw new BurnException("cancelled", "");
                active = format;
            }
            try
            {
                write();
                if (isCancelled) throw new BurnException("cancelled", "");
            }
            catch (COMException)
            {
                if (isCancelled) throw new BurnException("cancelled", "");
                throw;
            }
            finally
            {
                lock (gate) active = null;
            }
        }

        /// Davor entsteht der Vorspann, danach der Abspann.
        private void Count(long done, long total)
        {
            if (done < 0) report("prepare", 0);
            else if (done >= total) report("finish", 1);
            else report("write", (double)done / total);
        }

        /// Etwas langsamer brennt sauberer; mehr als gewünscht wird es nie.
        private static void SetSpeed(dynamic format, int speed)
        {
            int[] speeds = Imapi.Numbers(format.SupportedWriteSpeeds);
            if (speeds.Length == 0) return;
            int wanted = speed * Imapi.SectorsPerSecond;
            int[] calm = speeds.Where(value => value <= wanted).ToArray();
            format.SetWriteSpeed(calm.Length > 0 ? calm.Max() : speeds.Min(), false);
        }
    }
}
