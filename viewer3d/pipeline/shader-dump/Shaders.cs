using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using SteamDatabase.ValvePak;
using ValveResourceFormat.CompiledShader;
using ValveResourceFormat.Utils;
using Vortice.SpirvCross;

static class Shaders
{
    static readonly JsonSerializerOptions Indented = new() { WriteIndented = true };

    static readonly string[] Functions =
    [
        "sin", "cos", "tan", "frac", "floor", "ceil", "saturate", "clamp", "lerp", "dot4", "dot3", "dot2", "log", "log2", "log10",
        "exp", "exp2", "sqrt", "rsqrt", "sign", "abs", "pow", "step", "smoothstep", "float4", "float3", "float2", "time", "min", "max",
        "SrgbLinearToGamma", "SrgbGammaToLinear", "random", "normalize", "length", "sqr", "rotation2d", "rotate2d", "sincos",
        "TextureSize", "TextureAverageColor", "MatrixIdentity", "MatrixScale", "MatrixTranslate", "MatrixAxisAngle", "MatrixAxisToAxis",
        "MatrixMultiply", "MatrixColorCorrect", "MatrixColorCorrect2", "MatrixColorTint", "normalize_safe", "Remap01ScaleOffset",
        "radians", "degrees", "MatrixColorTint2", "MatrixColorTint3", "RemapVal", "RemapValClamped",
    ];

    public static void Dump(string vpk, string shader, string folder)
    {
        using var package = new Package();
        package.Read(vpk);
        using var collection = ShaderCollection.GetShaderCollection(shader + "_vulkan_50_ps.vcs", package);
        var features = collection.Get(VcsProgramType.Features) ?? throw new InvalidOperationException("no features program for " + shader);
        var ps = collection.Get(VcsProgramType.PixelShader) ?? throw new InvalidOperationException("no pixel shader for " + shader);
        var vs = collection.Get(VcsProgramType.VertexShader);

        var featureNames = features.StaticComboArray.Select(combo => combo.Name).ToList();
        var names = new Dictionary<uint, string>(StringToken.InvertedTable);
        foreach (var program in new[] { features, ps, vs })
            foreach (var variable in program?.VariableDescriptions ?? [])
                names[StringToken.Get(variable.Name)] = variable.Name;

        var table = new JsonObject
        {
            ["shader"] = shader,
            ["features"] = Combos(features),
            ["static"] = Combos(ps),
            ["ps"] = Variables(ps, names),
            ["vs"] = vs is null ? new JsonObject() : Variables(vs, names),
        };
        Program.Write(Path.Combine(folder, "table.json"), table.ToJsonString(Indented));

        var combos = new JsonObject();
        var mapping = new ConfigMappingParams(ps);
        foreach (var (id, entry) in ps.StaticComboEntries)
        {
            var state = mapping.GetConfigState(id);
            var combo = entry.Unserialize();
            var written = WriteGlsl(combo, Path.Combine(folder, $"ps_{id}.glsl"));
            combo.Dispose();
            if (!written) continue;
            combos[id.ToString(CultureInfo.InvariantCulture)] =
                new JsonObject(ps.StaticComboArray.Select((option, i) => KeyValuePair.Create(option.Name, (JsonNode?)state[i])));
        }
        Program.Write(Path.Combine(folder, "combos.json"), combos.ToJsonString(Indented));
        Console.WriteLine($"{shader}: {combos.Count} combos, {ps.VariableDescriptions.Length} variables");
    }

    static JsonArray Combos(VfxProgramData program) =>
        new(program.StaticComboArray.Select(combo => (JsonNode)new JsonObject { ["name"] = combo.Name }).ToArray());

    static bool WriteGlsl(VfxStaticComboData combo, string path)
    {
        if (combo.ShaderFiles.Length == 0 || combo.ShaderFiles[0] is not VfxShaderFileVulkan spirv || spirv.IsEmpty()) return false;
        if (!ShaderSpirvReflection.ReflectSpirv(spirv, Backend.GLSL, out var code))
            throw new InvalidOperationException("SPIR-V reflection failed for " + path + ": " + code);
        Program.Write(path, code.Replace("\r\n", "\n"));
        return true;
    }

    static JsonObject Variables(VfxProgramData program, Dictionary<uint, string> names)
    {
        var all = new JsonObject();
        foreach (var variable in program.VariableDescriptions)
        {
            var type = ShaderUtilHelpers.GetVfxVariableTypeString(variable.VfxType);
            var count = Math.Clamp(variable.RegisterElements, 1, 4);
            var isInt = type.StartsWith("int", StringComparison.Ordinal) || type.StartsWith("bool", StringComparison.Ordinal);
            var entry = new JsonObject
            {
                ["type"] = type,
                ["elements"] = variable.RegisterElements,
                ["default"] = new JsonArray((isInt ? variable.IntDefs.Take(count).Select(x => (JsonNode)x) : variable.FloatDefs.Take(count).Select(x => (JsonNode)x)).ToArray()),
            };
            if (type.StartsWith("Sampler", StringComparison.OrdinalIgnoreCase) || type.StartsWith("Texture", StringComparison.OrdinalIgnoreCase))
            {
                entry["srgb"] = variable.SrgbRead;
                if (!string.IsNullOrEmpty(variable.DefaultInputTexture)) entry["defaultTexture"] = variable.DefaultInputTexture;
            }
            if (variable.HasDynamicExpression)
            {
                try { entry["expr"] = Decode(variable.DynExp, names); }
                catch (InvalidDataException e) { Console.Error.WriteLine($"{variable.Name}: {e.Message}"); }
            }
            all[variable.Name] = entry;
        }
        return all;
    }

    static JsonArray Decode(byte[] code, Dictionary<uint, string> names)
    {
        var list = new JsonArray();
        using var reader = new BinaryReader(new MemoryStream(code));
        string Name(uint token) => names.TryGetValue(token, out var name) ? name : $"#{token:x8}";
        while (reader.BaseStream.Position < reader.BaseStream.Length)
        {
            var at = (int)reader.BaseStream.Position;
            var op = reader.ReadByte();
            JsonNode[] instruction = op switch
            {
                0x00 => ["END"],
                0x01 => ["NOP"],
                0x02 => ["JUMP", reader.ReadUInt16()],
                0x04 => ["BRANCH", reader.ReadUInt16(), reader.ReadUInt16()],
                0x06 => Function(reader),
                0x07 => ["PUSH", reader.ReadSingle()],
                0x08 => ["ASSIGN", reader.ReadByte()],
                0x09 => ["LOAD", reader.ReadByte()],
                0x0C => ["NOT"],
                0x0D => ["BIN", "=="],
                0x0E => ["BIN", "!="],
                0x0F => ["BIN", ">"],
                0x10 => ["BIN", ">="],
                0x11 => ["BIN", "<"],
                0x12 => ["BIN", "<="],
                0x13 => ["BIN", "+"],
                0x14 => ["BIN", "-"],
                0x15 => ["BIN", "*"],
                0x16 => ["BIN", "/"],
                0x17 => ["BIN", "%"],
                0x18 => ["NEG"],
                0x19 => ["EXT", Name(reader.ReadUInt32())],
                0x1A => ["FEATURE", reader.ReadByte()],
                0x1D => ["PARAM", Name(reader.ReadUInt32())],
                0x1E => ["SWIZZLE", reader.ReadByte()],
                0x1F => ["EXISTS", Name(reader.ReadUInt32())],
                0x22 => ["SYSTEM", reader.ReadByte()],
                _ => throw new InvalidDataException($"unsupported opcode 0x{op:x2} at {at}"),
            };
            list.Add(new JsonArray([at, .. instruction]));
            if (op == 0x00) break;
        }
        return list;
    }

    static JsonNode[] Function(BinaryReader reader)
    {
        var id = reader.ReadByte();
        reader.ReadByte();
        if (id >= Functions.Length) throw new InvalidDataException($"unknown function id 0x{id:x2}");
        return ["FUNC", Functions[id]];
    }
}
