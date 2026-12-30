using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace Sonora.Burner
{
    /// Zugang zu dem, was Windows selbst zum Brennen mitbringt (IMAPI2).
    internal static class Imapi
    {
        public const string Client = "Sonora";
        /// So viele Sektoren liest ein Laufwerk bei einfacher Geschwindigkeit.
        public const int SectorsPerSecond = 75;

        public static dynamic Create(string name)
        {
            Type type = Type.GetTypeFromProgID(name);
            if (type == null) throw new BurnException("no-imapi", name);
            return Activator.CreateInstance(type);
        }

        public static dynamic Open(string id)
        {
            dynamic recorder = Create("IMAPI2.MsftDiscRecorder2");
            recorder.InitializeDiscRecorder(id);
            return recorder;
        }

        public static dynamic Format(string name, dynamic recorder)
        {
            dynamic format = Create(name);
            format.Recorder = recorder;
            format.ClientName = Client;
            return format;
        }

        public static int[] Numbers(object list)
        {
            var numbers = new List<int>();
            var items = list as Array;
            if (items != null)
                foreach (object item in items) numbers.Add(Convert.ToInt32(item));
            return numbers.ToArray();
        }

        public static void Release(object item)
        {
            if (item != null && Marshal.IsComObject(item)) Marshal.FinalReleaseComObject(item);
        }
    }

    internal sealed class BurnException : Exception
    {
        public readonly string Code;

        public BurnException(string code, string message) : base(message)
        {
            Code = code;
        }
    }

    /// Welche Brenner es gibt und was gerade in ihnen liegt.
    internal static class Drives
    {
        private const int Recordable = 2;
        private const int Rewritable = 3;
        private const int NoMedia = unchecked((int)0xC0AA0202);

        /// Einmal je eingelegtem Rohling gefragt, nicht bei jedem Blick.
        private static readonly Dictionary<string, bool> Names = new Dictionary<string, bool>();
        private static readonly Dictionary<string, int> Silent = new Dictionary<string, int>();
        private const int Tries = 3;

        private static object WritesNames(string id, string disc)
        {
            if (disc != "blank")
            {
                // Beim Beschäftigtsein bleibt die Antwort, es ist dieselbe CD.
                if (disc != "busy")
                {
                    Names.Remove(id);
                    Silent.Remove(id);
                }
                return null;
            }
            bool known;
            if (Names.TryGetValue(id, out known)) return known;
            int silent;
            Silent.TryGetValue(id, out silent);
            bool? answer = DiscBurner.CanWriteNames(id);
            if (answer == null && silent + 1 < Tries)
            {
                Silent[id] = silent + 1;
                return null;
            }
            // Wer dreimal schweigt, schreibt beim Brennen auch keine Namen.
            Names[id] = answer == true;
            return Names[id];
        }

        public static List<object> List()
        {
            var drives = new List<object>();
            dynamic master = Imapi.Create("IMAPI2.MsftDiscMaster2");
            try
            {
                int count = master.Count;
                for (int index = 0; index < count; index++)
                {
                    string id = master[index];
                    try
                    {
                        object drive = Describe(id);
                        if (drive != null) drives.Add(drive);
                    }
                    catch (COMException)
                    {
                        // Ein Laufwerk, das gerade abgezogen wird, fehlt eben.
                    }
                }
            }
            finally
            {
                Imapi.Release(master);
            }
            return drives;
        }

        private static object Describe(string id)
        {
            dynamic recorder = Imapi.Open(id);
            dynamic format = Imapi.Create("IMAPI2.MsftDiscFormat2Data");
            try
            {
                if (!format.IsRecorderSupported(recorder)) return null;
                string letter = "";
                var paths = recorder.VolumePathNames as Array;
                if (paths != null && paths.Length > 0) letter = Convert.ToString(paths.GetValue(0)).TrimEnd('\\');
                string name = (Convert.ToString(recorder.VendorId).Trim() + " " + Convert.ToString(recorder.ProductId).Trim()).Trim();
                int sectors = 0;
                string disc = Look(format, recorder, out sectors);
                var drive = new Dictionary<string, object>();
                drive["id"] = id;
                drive["name"] = name;
                drive["letter"] = letter;
                drive["disc"] = disc;
                drive["sectors"] = sectors;
                drive["names"] = WritesNames(id, disc);
                return drive;
            }
            finally
            {
                Imapi.Release(format);
                Imapi.Release(recorder);
            }
        }

        /// `empty`, `blank`, `rewritable`, `used` oder `other` (etwa eine DVD).
        private static string Look(dynamic format, dynamic recorder, out int sectors)
        {
            sectors = 0;
            int type;
            try
            {
                format.Recorder = recorder;
                format.ClientName = Imapi.Client;
                type = format.CurrentPhysicalMediaType;
            }
            catch (COMException error)
            {
                return error.ErrorCode == NoMedia ? "empty" : "busy";
            }
            if (type > Rewritable) return "other";
            if (type != Recordable && type != Rewritable) return "used";
            try
            {
                bool blank = format.MediaHeuristicallyBlank;
                if (!blank) return type == Rewritable ? "rewritable" : "used";
                sectors = format.TotalSectorsOnMedia;
                return "blank";
            }
            catch (COMException)
            {
                return type == Rewritable ? "rewritable" : "used";
            }
        }
    }
}
