using System.Globalization;
using System.Numerics;
using System.Text.Json;
using System.Text.Json.Nodes;
using SteamDatabase.ValvePak;
using ValveKeyValue;
using ValveResourceFormat;
using ValveResourceFormat.IO;
using ValveResourceFormat.ResourceTypes;
using ValveResourceFormat.ResourceTypes.ModelAnimation;
using ValveResourceFormat.ResourceTypes.ModelAnimation2;
using ValveResourceFormat.Serialization.KeyValues;

static class Extract
{
    static readonly JsonSerializerOptions Compact = new() { WriteIndented = false };
    static readonly JsonSerializerOptions Indented = new() { WriteIndented = true };

    public static void Run(string vpk, string jobsPath, string reportPath)
    {
        var jobs = JsonNode.Parse(File.ReadAllText(jobsPath))!.AsArray();
        using var package = new Package();
        package.Read(vpk);
        using var loader = new GameFileLoader(package, null);
        var report = new JsonArray();
        foreach (var job in jobs)
        {
            var kind = (string)job!["kind"]!;
            var path = (string)job["path"]!;
            var entry = new JsonObject { ["kind"] = kind, ["path"] = path };
            try
            {
                var output = Program.Output((string)job["out"]!);
                if (kind == "raw") entry["out"] = Raw(package, path, output);
                else
                {
                    using var resource = loader.LoadFileCompiled(path) ?? throw new FileNotFoundException("not in the VPK: " + path);
                    if (kind == "texture" && resource.DataBlock is Texture texture)
                        entry["reflectivity"] = new JsonArray(texture.Reflectivity.X, texture.Reflectivity.Y, texture.Reflectivity.Z, texture.Reflectivity.W);
                    entry["out"] = kind switch
                    {
                        "texture" => Picture(resource, output),
                        "material" => WriteJson(output, MaterialJson(resource)),
                        "kv" => WriteJson(output, Kv(resource.DataBlock is KeyValuesOrNTRO other ? other.Data : ((BinaryKV3)resource.DataBlock!).Data)),
                        "model" => ModelFiles(resource, loader, output),
                        "attachments" => WriteJson(output, Attachments(resource, loader)),
                        "clip" => WriteJson(output, Clip(resource, loader)),
                        "sheet" => Sheet((Texture)resource.DataBlock!, output),
                        "sound" => Voice((Sound)resource.DataBlock!, output),
                        _ => throw new ArgumentException("unknown kind " + kind),
                    };
                }
            }
            catch (Exception e)
            {
                entry["error"] = e.Message;
                Console.Error.WriteLine($"{kind} {path}: {e.Message}");
            }
            report.Add(entry);
        }
        Program.Write(reportPath, report.ToJsonString(Indented));
        Console.WriteLine($"extract: {report.Count} jobs, {report.Count(entry => entry!["error"] != null)} failed");
    }

    static string WriteJson(string path, JsonNode? node)
    {
        File.WriteAllText(path, node!.ToJsonString(Compact));
        return path;
    }

    static string Raw(Package package, string path, string output)
    {
        var entry = package.FindEntry(path) ?? throw new FileNotFoundException("not in the VPK: " + path);
        package.ReadEntry(entry, out var bytes);
        File.WriteAllBytes(output, bytes);
        return output;
    }

    static string Voice(Sound sound, string output)
    {
        var path = Path.ChangeExtension(output, "." + sound.SoundType.ToString().ToLowerInvariant());
        File.WriteAllBytes(path, sound.GetSound());
        return path;
    }

    static string Picture(Resource resource, string output)
    {
        using var content = new TextureExtract(resource).ToContentFile();
        var image = content.SubFiles.FirstOrDefault(file => Path.GetExtension(file.FileName) is ".png" or ".exr");
        var data = image?.Extract?.Invoke() ?? throw new InvalidDataException("no image in the texture");
        var isExr = data is [0x76, 0x2f, 0x31, 0x01, ..];
        var path = Path.ChangeExtension(output, isExr ? ".exr" : ".png");
        File.WriteAllBytes(path, data);
        return path;
    }

    static string Sheet(Texture texture, string output)
    {
        var frames = new JsonArray();
        foreach (var sequence in texture.GetSpriteSheetData()?.Sequences ?? [])
        {
            var row = new JsonArray();
            foreach (var frame in sequence.Frames)
            {
                var image = frame.Images[0];
                row.Add(new JsonArray(image.UncroppedMin.X, image.UncroppedMin.Y, image.UncroppedMax.X, image.UncroppedMax.Y, image.CroppedMin.X, image.CroppedMin.Y, image.CroppedMax.X, image.CroppedMax.Y, frame.DisplayTime));
            }
            frames.Add(new JsonObject { ["frames"] = row });
        }
        using var bitmap = texture.GenerateBitmap();
        using var file = File.Create(Path.ChangeExtension(output, ".png"));
        bitmap.Encode(file, SkiaSharp.SKEncodedImageFormat.Png, 100);
        return WriteJson(output, new JsonObject { ["width"] = texture.Width, ["height"] = texture.Height, ["format"] = texture.Format.ToString(), ["flags"] = texture.Flags.ToString(), ["sequences"] = frames });
    }

    static JsonObject MaterialJson(Resource resource)
    {
        var material = (Material)resource.DataBlock!;
        return new JsonObject
        {
            ["shader"] = material.ShaderName,
            ["ints"] = Object(material.IntParams.Select(p => (p.Key, (JsonNode?)p.Value))),
            ["floats"] = Object(material.FloatParams.Select(p => (p.Key, (JsonNode?)p.Value))),
            ["vectors"] = Object(material.VectorParams.Select(p => (p.Key, (JsonNode?)new JsonArray(p.Value.X, p.Value.Y, p.Value.Z, p.Value.W)))),
            ["textures"] = Object(material.TextureParams.Select(p => (p.Key, (JsonNode?)p.Value))),
            ["attributes"] = Object(material.StringAttributes.Select(p => (p.Key, (JsonNode?)p.Value))),
            ["intAttributes"] = Object(material.IntAttributes.Select(p => (p.Key, (JsonNode?)p.Value))),
        };
    }

    static JsonObject Object(IEnumerable<(string Key, JsonNode? Value)> items)
    {
        var all = new JsonObject();
        foreach (var (key, value) in items) all[key] = value;
        return all;
    }

    static JsonNode? Kv(KVObject value)
    {
        switch (value.ValueType)
        {
            case KVValueType.Collection:
                {
                    var all = new JsonObject();
                    foreach (var (key, child) in value) all[key] = Kv(child);
                    return all;
                }
            case KVValueType.Array:
                {
                    var all = new JsonArray();
                    foreach (var child in value.AsArraySpan()) all.Add(Kv(child));
                    return all;
                }
            case KVValueType.Null: return null;
            case KVValueType.Boolean: return value.ToBoolean(CultureInfo.InvariantCulture);
            case KVValueType.String: return value.ToString(CultureInfo.InvariantCulture);
            case KVValueType.BinaryBlob: return new JsonObject { ["binaryBlob"] = value.AsBlob().Length };
            case KVValueType.FloatingPoint:
            case KVValueType.FloatingPoint64:
                return value.ToDouble(CultureInfo.InvariantCulture);
            case KVValueType.UInt64:
                return value.ToUInt64(CultureInfo.InvariantCulture).ToString(CultureInfo.InvariantCulture);
            default:
                return value.ToInt64(CultureInfo.InvariantCulture);
        }
    }

    static JsonObject SkeletonJson(Skeleton skeleton) => new()
    {
        ["name"] = skeleton.Name,
        ["bones"] = new JsonArray(skeleton.Bones.Select(bone => (JsonNode)bone.Name).ToArray()),
        ["parents"] = new JsonArray(skeleton.Bones.Select(bone => (JsonNode)(bone.Parent?.Index ?? -1)).ToArray()),
        ["pos"] = new JsonArray(skeleton.Bones.Select(bone => (JsonNode)Vec(bone.Position)).ToArray()),
        ["rot"] = new JsonArray(skeleton.Bones.Select(bone => (JsonNode)Quat(bone.Angle)).ToArray()),
    };

    static JsonArray Vec(Vector3 v) => [Round(v.X), Round(v.Y), Round(v.Z)];
    static JsonArray Quat(Quaternion q) => [Round(q.X), Round(q.Y), Round(q.Z), Round(q.W)];
    static double Round(float x) => Math.Round(x, 6);

    static string ModelFiles(Resource resource, IFileLoader loader, string output)
    {
        var glb = Path.ChangeExtension(output, ".glb");
        var exporter = new GltfModelExporter(loader)
        {
            ProgressReporter = new Progress<string>(_ => { }),
            ExportMaterials = false,
            ExportAnimations = false,
            AdaptTextures = false,
            SatelliteImages = false,
        };
        exporter.Export(resource, glb);

        var model = (Model)resource.DataBlock!;
        var meshes = new JsonArray();
        EachMesh(model, loader, (mesh, name) => meshes.Add(new JsonObject { ["name"] = name, ["drawCalls"] = DrawCalls(mesh) }));
        WriteJson(output, new JsonObject
        {
            ["name"] = model.Name,
            ["skeleton"] = SkeletonJson(model.Skeleton),
            ["keyValueText"] = model.Data.GetSubCollection("m_modelInfo")?.GetStringProperty("m_keyValueText") ?? "",
            ["meshes"] = meshes,
        });
        return glb;
    }

    static void EachMesh(Model model, IFileLoader loader, Action<Mesh, string> visit)
    {
        foreach (var (mesh, _, name, _) in model.GetEmbeddedMeshesAndLoD()) visit(mesh, name);
        foreach (var (_, name, _) in model.GetReferenceMeshNamesAndLoD())
        {
            using var resource = loader.LoadFileCompiled(name);
            if (resource?.DataBlock is Mesh mesh) visit(mesh, name);
        }
    }

    static JsonArray DrawCalls(Mesh mesh) =>
        new(mesh.Data.GetArray("m_sceneObjects")
            .SelectMany(scene => scene.GetArray("m_drawCalls"))
            .Select(call => (JsonNode)new JsonObject { ["material"] = call.GetStringProperty("m_material") })
            .ToArray());

    static JsonObject Attachments(Resource resource, IFileLoader loader)
    {
        var model = (Model)resource.DataBlock!;
        var found = new JsonArray();
        void Add(KVObject data)
        {
            foreach (var (key, child) in data)
                if (key.Contains("attach", StringComparison.OrdinalIgnoreCase)) found.Add(Kv(child));
        }
        EachMesh(model, loader, (mesh, _) => Add(mesh.Data));
        Add(model.Data);
        return new JsonObject { ["skeleton"] = SkeletonJson(model.Skeleton), ["attachments"] = found };
    }

    static JsonObject Clip(Resource resource, IFileLoader loader)
    {
        var clip = (AnimationClip)resource.DataBlock!;
        var json = ClipTracks(clip, loader);
        json["secondary"] = new JsonArray(clip.SecondaryAnimations.Select(second => (JsonNode)ClipTracks(second, loader)).ToArray());
        return json;
    }

    static JsonObject ClipTracks(AnimationClip clip, IFileLoader loader)
    {
        var skeleton = Skeleton.FromSkeletonResource(loader, clip.SkeletonName) ?? throw new InvalidDataException("skeleton not found: " + clip.SkeletonName);
        var bones = new FrameBone[skeleton.Bones.Length];
        var tracks = skeleton.Bones.Select(_ => (T: new List<float>(), R: new List<float>())).ToArray();
        for (var frame = 0; frame < clip.NumFrames; frame++)
        {
            clip.ReadFrame(frame, bones);
            for (var i = 0; i < bones.Length; i++)
            {
                var p = bones[i].Position;
                var q = bones[i].Angle;
                tracks[i].T.AddRange([p.X, p.Y, p.Z]);
                tracks[i].R.AddRange([q.X, q.Y, q.Z, q.W]);
            }
        }
        var json = SkeletonJson(skeleton);
        json["clip"] = clip.Name;
        json["skeletonName"] = clip.SkeletonName;
        json["duration"] = clip.Duration;
        json["frames"] = clip.NumFrames;
        json["additive"] = clip.IsAdditive;
        json["tracks"] = new JsonArray(tracks.Select(track => (JsonNode)new JsonArray(Track(track.T, 3), Track(track.R, 4))).ToArray());
        return json;
    }

    static JsonArray Track(List<float> values, int size)
    {
        var constant = true;
        for (var i = size; i < values.Count && constant; i++) constant = Math.Abs(values[i] - values[i % size]) < 1e-6f;
        return new JsonArray((constant ? values.Take(size) : values).Select(x => (JsonNode)Round(x)).ToArray());
    }
}
