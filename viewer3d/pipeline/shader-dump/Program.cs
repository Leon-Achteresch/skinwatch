using System.Text;

static class Program
{
    static readonly string SourceRoot = Root("CS2_SOURCE");
    static readonly string OutputRoot = Root("CS2_EXTRACTED");

    static int Main(string[] args)
    {
        try
        {
            var options = ParseArgs(args.Skip(1).ToArray());
            var vpk = Inside(SourceRoot, options["vpk"]);
            switch (args[0])
            {
                case "extract":
                    Extract.Run(vpk, options["jobs"], options["report"]);
                    break;
                case "shader":
                    Shaders.Dump(vpk, options["shader"], Path.Combine(options["out"], options["shader"]));
                    break;
                default:
                    throw new ArgumentException("unknown command " + args[0]);
            }
            return 0;
        }
        catch (Exception e)
        {
            Console.Error.WriteLine("shader-dump: " + e.Message);
            return 1;
        }
    }

    static string Root(string name) =>
        Path.GetFullPath(Environment.GetEnvironmentVariable(name) ?? throw new ArgumentException(name + " is not set"));

    static Dictionary<string, string> ParseArgs(string[] args) =>
        args.Chunk(2).ToDictionary(pair => pair[0].TrimStart('-'), pair => pair[1]);

    static string Inside(string root, string path)
    {
        var full = Path.GetFullPath(path);
        if (!full.StartsWith(root + Path.DirectorySeparatorChar, StringComparison.Ordinal))
            throw new ArgumentException($"{full} is outside {root}");
        return full;
    }

    public static string Output(string path)
    {
        var full = Inside(OutputRoot, path);
        Directory.CreateDirectory(Path.GetDirectoryName(full)!);
        return full;
    }

    public static void Write(string path, string text) => File.WriteAllText(Output(path), text, new UTF8Encoding(false));
}
