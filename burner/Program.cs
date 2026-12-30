using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;

namespace Sonora.Burner
{
    /// Der kleine Helfer neben Sonora. Aufträge kommen als JSON-Zeilen herein,
    /// Antworten gehen genauso hinaus. Endet die Eingabe, endet auch er.
    internal static class Program
    {
        private const int LookEveryMs = 1500;

        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
        private static readonly StreamWriter Output =
            new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false)) { AutoFlush = true };
        private static readonly BlockingCollection<Dictionary<string, object>> Orders =
            new BlockingCollection<Dictionary<string, object>>();
        private static volatile DiscBurner burner;

        [MTAThread]
        private static void Main()
        {
            var reader = new Thread(ReadOrders) { IsBackground = true };
            reader.Start();
            string before = null;
            while (true)
            {
                Dictionary<string, object> order;
                if (Orders.TryTake(out order, before == null ? 0 : LookEveryMs))
                {
                    Carry(order);
                    before = null;
                }
                else if (Orders.IsCompleted)
                {
                    return;
                }
                string now = LookAround();
                if (now != before) Output.WriteLine(now);
                before = now;
            }
        }

        private static void ReadOrders()
        {
            var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
            string line;
            while ((line = input.ReadLine()) != null)
            {
                if (line.Length == 0) continue;
                var order = Json.Deserialize<Dictionary<string, object>>(line);
                if (Text(order, "do") != "cancel")
                {
                    Orders.Add(order);
                    continue;
                }
                var running = burner;
                if (running != null) running.Cancel();
            }
            Orders.CompleteAdding();
        }

        private static string LookAround()
        {
            var message = new Dictionary<string, object>();
            message["type"] = "drives";
            try
            {
                message["drives"] = Drives.List();
            }
            catch (Exception error)
            {
                message["drives"] = new object[0];
                message["problem"] = Describe(error);
            }
            return Json.Serialize(message);
        }

        private static void Carry(Dictionary<string, object> order)
        {
            string last = null;
            var active = new DiscBurner((step, done) =>
            {
                string line = Json.Serialize(new Dictionary<string, object>
                {
                    { "type", "progress" },
                    { "step", step },
                    { "done", Math.Round(done, 3) },
                });
                if (line == last) return;
                last = line;
                Output.WriteLine(line);
            });
            burner = active;
            try
            {
                string drive = Text(order, "drive");
                bool hasPauses = false;
                object toc = null;
                switch (Text(order, "do"))
                {
                    case "sound":
                        hasPauses = active.BurnSound(
                            drive,
                            Text(order, "pcm"),
                            Json.ConvertToType<int[]>(order["tracks"]),
                            Text(order, "text"),
                            Convert.ToInt32(order["speed"]));
                        break;
                    case "files":
                        active.BurnFiles(drive, Text(order, "folder"), Text(order, "label"));
                        break;
                    case "toc":
                        using (var disc = AudioDisc.Open(drive)) toc = disc.Toc();
                        break;
                    case "rip":
                        active.Rip(
                            drive,
                            Convert.ToInt32(order["start"]),
                            Convert.ToInt32(order["sectors"]),
                            Text(order, "file"),
                            true.Equals(order["careful"]));
                        break;
                    case "erase":
                        active.Erase(drive);
                        break;
                    case "eject":
                        DiscBurner.Eject(drive);
                        break;
                    default:
                        throw new BurnException("unknown", Text(order, "do"));
                }
                Output.WriteLine(Json.Serialize(new Dictionary<string, object>
                {
                    { "type", "done" },
                    { "hasPauses", hasPauses },
                    { "hasText", active.HasText },
                    { "toc", toc },
                }));
            }
            catch (Exception error)
            {
                Output.WriteLine(Json.Serialize(new Dictionary<string, object>
                {
                    { "type", "failed" },
                    { "problem", Describe(error) },
                }));
            }
            finally
            {
                burner = null;
            }
        }

        private static Dictionary<string, object> Describe(Exception error)
        {
            var known = error as BurnException;
            var external = error as ExternalException;
            return new Dictionary<string, object>
            {
                { "code", known != null ? known.Code : external != null ? external.ErrorCode.ToString("X8") : "error" },
                { "message", error.Message },
            };
        }

        private static string Text(Dictionary<string, object> order, string name)
        {
            object value;
            return order.TryGetValue(name, out value) ? value as string : null;
        }
    }
}
