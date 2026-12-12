using System;
using System.IO;
using System.Reflection;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Luuke42.BockenemSkatepark.Editor
{
    /// <summary>
    /// 1-click Unity 2022.3.5f1 Editor builder & BMX Streets Scene AssetBundle exporter.
    ///
    /// Automatically wires:
    ///   - All 10 tileable 1024px PBR materials (Albedo + Normal + HDRP MaskMap)
    ///   - 360-degree equirectangular cloud skybox (RenderSettings.skybox + HDRP Global Volume HDRISky/Fog/Exposure)
    ///   - Matching afternoon sunlight direction
    ///   - MeshColliders on all rideable surfaces + SpawnPoint
    ///   - Exact UnityFS 2022.3.5f1 LZMA Scene AssetBundle export ("Skatepark Bockenem" + "Skatepark Bockenem.png")
    /// </summary>
    public static class BockenemMapBuilder
    {
        private const string MapDisplayName = "Skatepark Bockenem";
        private const string AssetRoot = "Assets/BockenemSkatepark";
        private const string ScenePath = AssetRoot + "/SkateparkBockenem.unity";
        private const string MeshPath = AssetRoot + "/output/bockenem_skatepark.obj";
        private const string TexDir = AssetRoot + "/output/textures";
        private const string FoliageDir = AssetRoot + "/output/foliage";
        private const string SkyboxTexPath = TexDir + "/bockenem_skybox.png";
        private const string ThumbnailSrcPath = AssetRoot + "/output/Skatepark Bockenem.png";
        private const string ExportDir = "Exports/BockenemSkatepark";

        [MenuItem("Tools/BMX Streets/1. Setup Bockenem Scene")]
        public static void SetupBockenemScene()
        {
            if (!File.Exists(MeshPath))
            {
                EditorUtility.DisplayDialog(
                    "Bockenem Mesh Not Found",
                    $"Expected OBJ at:\n{MeshPath}\n\nCopy mods/bockenem-skatepark/output/ into {AssetRoot}/output/ first.",
                    "OK"
                );
                return;
            }

            // Ensure OBJ imports at 1:1 meter scale with readable mesh & auto-generated Lightmap UVs (UV2) for Baked GI
            var importer = AssetImporter.GetAtPath(MeshPath) as ModelImporter;
            if (importer != null)
            {
                importer.globalScale = 1.0f;
                importer.isReadable = true;
                importer.addCollider = false;
                importer.generateSecondaryUV = true;
                importer.secondaryUVPackMargin = 4.0f;
                importer.SaveAndReimport();
            }

            // Create clean new scene
            Scene scene = EditorSceneManager.NewScene(NewSceneSetup.DefaultGameObjects, NewSceneMode.Single);

            // Configure Mixed afternoon sun (Baked Indirect GI + crisp realtime bike/rider shadows)
            Light sun = UnityEngine.Object.FindObjectOfType<Light>();
            if (sun != null)
            {
                sun.type = LightType.Directional;
                sun.lightmapBakeType = LightmapBakeType.Mixed;
                sun.transform.rotation = Quaternion.LookRotation(new Vector3(0.52f, -0.58f, -0.63f).normalized, Vector3.up);
                sun.color = new Color(1.0f, 0.96f, 0.90f);
                sun.intensity = IsHdrpProject() ? 95000f : 1.35f; // Lux for HDRP vs unitless for URP/Standard
                sun.shadows = LightShadows.Soft;
            }

            // Configure Unity Progressive Lightmapper defaults (Baked Indirect + Ambient Occlusion)
            ConfigureLightingSettings();

            // Setup 360 Skybox + HDRP Global Volume (HDRISky + Fog + Exposure)
            SetupSkyboxAndVolume();

            // Instantiate Bockenem Skatepark root
            GameObject prefab = AssetDatabase.LoadAssetAtPath<GameObject>(MeshPath);
            GameObject park = (GameObject)PrefabUtility.InstantiatePrefab(prefab);
            park.name = "BockenemSkatepark_Root";
            park.transform.position = Vector3.zero;
            park.transform.rotation = Quaternion.identity;

            // Create all 10 full PBR materials (Albedo + Normal + HDRP MaskMap)
            Material matAsphalt = CreatePbrMaterial("Mat_Bockenem_Asphalt", "asphalt", new Vector2(1.0f, 1.0f), 0.0f, 0.20f);
            Material matConcrete = CreatePbrMaterial("Mat_Bockenem_Concrete", "concrete", new Vector2(0.5f, 0.5f), 0.0f, 0.36f);
            Material matSteel = CreatePbrMaterial("Mat_Bockenem_GalvanizedSteel", "galvanized_steel", new Vector2(1.5f, 1.5f), 0.85f, 0.58f);
            Material matRoof = CreatePbrMaterial("Mat_Bockenem_RoofTile", "roof_tiles", new Vector2(0.45f, 0.45f), 0.0f, 0.25f);
            Material matWood = CreatePbrMaterial("Mat_Bockenem_KonfettiWood", "wood_cladding", new Vector2(0.35f, 0.35f), 0.0f, 0.24f);
            Material matPlaster = CreatePbrMaterial("Mat_Bockenem_WhitePlaster", "white_plaster", new Vector2(0.4f, 0.4f), 0.0f, 0.16f);
            Material matBrick = CreatePbrMaterial("Mat_Bockenem_BrickPavers", "brick_pavers", new Vector2(0.65f, 0.65f), 0.0f, 0.22f);
            Material matGrass = CreatePbrMaterial("Mat_Bockenem_Grass", "grass", new Vector2(0.18f, 0.18f), 0.0f, 0.12f);
            Material matFoliage = CreatePbrMaterial("Mat_Bockenem_Foliage", "foliage", new Vector2(0.6f, 0.6f), 0.0f, 0.18f);
            Material matBark = CreatePbrMaterial("Mat_Bockenem_Bark", "bark", new Vector2(1.0f, 0.5f), 0.0f, 0.12f);

            // Small accent materials
            Material matWinFrame = CreateSimpleMaterial("Mat_Bockenem_GreenWindow", new Color(0.22f, 0.41f, 0.24f), 0.0f, 0.40f);
            Material matGlass = CreateSimpleMaterial("Mat_Bockenem_Glass", new Color(0.14f, 0.19f, 0.24f), 0.15f, 0.90f);
            Material matWheelie = CreateSimpleMaterial("Mat_Bockenem_Biomuelltonne_HDPE", new Color(0.16f, 0.35f, 0.19f), 0.0f, 0.48f);
            Material matRubber = CreateSimpleMaterial("Mat_Bockenem_WheelieRubber", new Color(0.12f, 0.12f, 0.13f), 0.0f, 0.25f);

            bool hasSketchfabFoliage = File.Exists(FoliageDir + "/spruce_tree.obj")
                && File.Exists(FoliageDir + "/foliage_placements.json");

            int colliderCount = 0;
            foreach (MeshRenderer mr in park.GetComponentsInChildren<MeshRenderer>(true))
            {
                string n = mr.gameObject.name.ToLowerInvariant();
                bool isScenery = n.StartsWith("scenery_");

                // When real CC-BY Sketchfab trees/ivy are present in output/foliage/, hide the procedural placeholder trees & east ivy
                if (hasSketchfabFoliage && (n.Contains("_spruce_") || n.Contains("_poplar_") || n.Contains("east_ivy")))
                {
                    mr.gameObject.SetActive(false);
                    continue;
                }

                if (n.Contains("asphalt")) mr.sharedMaterial = matAsphalt;
                else if (n.Contains("metal") || n.Contains("railing") || n.Contains("flatbar") || n.Contains("fence")) mr.sharedMaterial = matSteel;
                else if (n.Contains("grass")) mr.sharedMaterial = matGrass;
                else if (n.Contains("canopy") || n.Contains("hedge") || n.Contains("ivy")) mr.sharedMaterial = matFoliage;
                else if (n.Contains("trunk")) mr.sharedMaterial = matBark;
                else if (n.Contains("roof")) mr.sharedMaterial = matRoof;
                else if (n.Contains("white_base")) mr.sharedMaterial = matPlaster;
                else if (n.Contains("window_frame")) mr.sharedMaterial = matWinFrame;
                else if (n.Contains("window_glass")) mr.sharedMaterial = matGlass;
                else if (n.Contains("wheelie_bin_rubber")) mr.sharedMaterial = matRubber;
                else if (n.Contains("wheelie_bin")) mr.sharedMaterial = matWheelie;
                else if (n.Contains("brick_border")) mr.sharedMaterial = matBrick;
                else if (n.Contains("konfetti_walls") || n.Contains("north_annex_walls")) mr.sharedMaterial = matWood;
                else mr.sharedMaterial = matConcrete;

                // Mark all static park meshes as ContributeGI + ReflectionProbeStatic for baked GI & AO
                GameObjectUtility.SetStaticEditorFlags(
                    mr.gameObject,
                    StaticEditorFlags.ContributeGI | StaticEditorFlags.ReflectionProbeStatic | StaticEditorFlags.BatchingStatic
                );

                if (!isScenery || n.Contains("grass") || n.Contains("brick") || n.Contains("fence") || n.Contains("walls") || n.Contains("white_base") || n.Contains("wheelie"))
                {
                    if (mr.gameObject.GetComponent<MeshCollider>() == null)
                    {
                        mr.gameObject.AddComponent<MeshCollider>();
                        colliderCount++;
                    }
                }
            }

            // Spawn real CC-BY-4.0 Sketchfab Spruce Trees, Poplar Trees & Fence Ivy from output/foliage/
            if (hasSketchfabFoliage)
            {
                SpawnSketchfabFoliage();
            }

            // Place Light Probe Grid across the park (0.4m ride height + 2.6m air height) so the dynamic BMX rider & bike
            // receive smooth baked concrete/sky bounce lighting everywhere
            CreateParkLightProbes();

            // Place a baked Reflection Probe over the park center so galvanized steel & chrome bike parts reflect the park + sky
            CreateParkReflectionProbe();

            // Create Player Spawn point slightly above asphalt (matching layout.json)
            var spawn = new GameObject("SpawnPoint");
            spawn.transform.position = new Vector3(-3.0f, 0.55f, -8.2f);
            spawn.transform.rotation = Quaternion.Euler(0f, 0f, 0f);

            Directory.CreateDirectory(Path.GetDirectoryName(ScenePath)!);
            EditorSceneManager.SaveScene(scene, ScenePath);
            AssetDatabase.Refresh();

            var sceneImporter = AssetImporter.GetAtPath(ScenePath);
            if (sceneImporter != null)
            {
                sceneImporter.assetBundleName = MapDisplayName;
                sceneImporter.SaveAndReimport();
            }

            Debug.Log($"[BockenemMapBuilder] Scene created at {ScenePath} ({colliderCount} MeshColliders, 10 PBR materials + 360 Skybox). Ready to export!");
        }

        [MenuItem("Tools/BMX Streets/2. Bake Realistic Lighting (Mixed GI + AO)")]
        public static void BakeParkLighting()
        {
            if (!File.Exists(ScenePath))
            {
                EditorUtility.DisplayDialog("Scene Missing", "Run '1. Setup Bockenem Scene' first.", "OK");
                return;
            }
            EditorSceneManager.SaveOpenScenes();
            Debug.Log("[BockenemMapBuilder] Starting Progressive GPU/CPU Lightmap Bake (Mixed GI + Baked AO + Light Probes)...");
            Lightmapping.BakeAsync();
        }

        [MenuItem("Tools/BMX Streets/3. Export BMX Streets Map Bundle")]
        public static void ExportBmxStreetsMapBundle()
        {
            if (!File.Exists(ScenePath))
            {
                EditorUtility.DisplayDialog("Scene Missing", "Run '1. Setup Bockenem Scene' first.", "OK");
                return;
            }

            EditorSceneManager.SaveOpenScenes();
            Directory.CreateDirectory(ExportDir);

            // Exact build settings matching Chelmski spot (UnityFS v8, Unity 2022.3.5f1, LZMA Scene Bundle)
            var builds = new[]
            {
                new AssetBundleBuild
                {
                    assetBundleName = MapDisplayName,
                    assetNames = new[] { ScenePath }
                }
            };

            BuildPipeline.BuildAssetBundles(
                ExportDir,
                builds,
                BuildAssetBundleOptions.None,
                BuildTarget.StandaloneWindows64
            );

            string builtLower = Path.Combine(ExportDir, MapDisplayName.ToLowerInvariant());
            string finalBundle = Path.Combine(ExportDir, MapDisplayName);
            if (File.Exists(builtLower) && !string.Equals(builtLower, finalBundle, StringComparison.Ordinal))
            {
                if (File.Exists(finalBundle)) File.Delete(finalBundle);
                File.Move(builtLower, finalBundle);
            }

            string finalThumb = Path.Combine(ExportDir, MapDisplayName + ".png");
            if (File.Exists(ThumbnailSrcPath))
            {
                File.Copy(ThumbnailSrcPath, finalThumb, overwrite: true);
            }

            foreach (string extra in Directory.GetFiles(ExportDir, "*.manifest"))
            {
                File.Delete(extra);
            }
            string rootManifest = Path.Combine(ExportDir, Path.GetFileName(ExportDir));
            if (File.Exists(rootManifest)) File.Delete(rootManifest);

            Debug.Log($"[BockenemMapBuilder] Exported BMX Streets map to:\n  {Path.GetFullPath(finalBundle)}\n  {Path.GetFullPath(finalThumb)}\nCopy both files to Documents\\BMX Streets\\Maps\\");
            EditorUtility.RevealInFinder(finalBundle);
        }

        [Serializable]
        private class FoliagePlacement
        {
            public float x;
            public float y;
            public float z;
            public float height;
            public float rot_y_deg;
        }

        [Serializable]
        private class FoliagePlacementData
        {
            public FoliagePlacement[] spruce_trees = Array.Empty<FoliagePlacement>();
            public FoliagePlacement[] poplar_trees = Array.Empty<FoliagePlacement>();
            public FoliagePlacement[] fence_ivy = Array.Empty<FoliagePlacement>();
        }

        private static void SpawnSketchfabFoliage()
        {
            string jsonPath = FoliageDir + "/foliage_placements.json";
            if (!File.Exists(jsonPath)) return;

            var data = JsonUtility.FromJson<FoliagePlacementData>(File.ReadAllText(jsonPath));
            var parent = new GameObject("Bockenem_SketchfabFoliage");

            Material spruceBark = CreateFoliageMaterial("Mat_Sketchfab_SpruceBark", "spruce_bark", alphaCutout: false);
            Material spruceBranch = CreateFoliageMaterial("Mat_Sketchfab_SpruceBranch", "spruce_branch", alphaCutout: true);
            Material poplarBark = CreateFoliageMaterial("Mat_Sketchfab_PoplarBark", "poplar_bark", alphaCutout: false);
            Material poplarBranch = CreateFoliageMaterial("Mat_Sketchfab_PoplarBranch", "poplar_branch", alphaCutout: true);
            Material ivyMat = CreateFoliageMaterial("Mat_Sketchfab_Ivy", "ivy", alphaCutout: true);

            SpawnFoliageGroup(parent.transform, FoliageDir + "/spruce_tree.obj", data.spruce_trees, "Spruce", spruceBark, spruceBranch);
            SpawnFoliageGroup(parent.transform, FoliageDir + "/poplar_tree.obj", data.poplar_trees, "Poplar", poplarBark, poplarBranch);
            SpawnFoliageGroup(parent.transform, FoliageDir + "/ivy_fence.obj", data.fence_ivy, "FenceIvy", ivyMat, ivyMat);

            Debug.Log($"[BockenemMapBuilder] Spawned Sketchfab CC-BY foliage: {data.spruce_trees.Length} spruces, {data.poplar_trees.Length} poplars, {data.fence_ivy.Length} fence ivy clusters.");
        }

        private static void SpawnFoliageGroup(
            Transform parent,
            string objPath,
            FoliagePlacement[] placements,
            string prefix,
            Material barkMat,
            Material leafMat)
        {
            if (!File.Exists(objPath) || placements == null) return;
            var importer = AssetImporter.GetAtPath(objPath) as ModelImporter;
            if (importer != null)
            {
                importer.globalScale = 1.0f;
                importer.generateSecondaryUV = true;
                importer.SaveAndReimport();
            }

            GameObject prefab = AssetDatabase.LoadAssetAtPath<GameObject>(objPath);
            if (prefab == null) return;

            for (int i = 0; i < placements.Length; i++)
            {
                FoliagePlacement p = placements[i];
                GameObject inst = (GameObject)PrefabUtility.InstantiatePrefab(prefab);
                inst.name = $"{prefix}_{i:00}";
                inst.transform.SetParent(parent, false);
                inst.transform.position = new Vector3(p.x, p.y, p.z);
                inst.transform.rotation = Quaternion.Euler(0f, p.rot_y_deg, 0f);
                inst.transform.localScale = Vector3.one * p.height;

                foreach (MeshRenderer mr in inst.GetComponentsInChildren<MeshRenderer>(true))
                {
                    string n = mr.gameObject.name.ToLowerInvariant();
                    mr.sharedMaterial = n.Contains("bark") ? barkMat : leafMat;
                    GameObjectUtility.SetStaticEditorFlags(mr.gameObject, StaticEditorFlags.ContributeGI | StaticEditorFlags.BatchingStatic);
                }
            }
        }

        private static Material CreateFoliageMaterial(string name, string prefix, bool alphaCutout)
        {
            Material mat = CreateSimpleMaterial(name, Color.white, 0.0f, alphaCutout ? 0.18f : 0.14f);
            string albedoPath = $"{FoliageDir}/{prefix}_albedo.png";
            string normalPath = $"{FoliageDir}/{prefix}_normal.png";

            if (alphaCutout)
            {
                var tiA = AssetImporter.GetAtPath(albedoPath) as TextureImporter;
                if (tiA != null) { tiA.alphaIsTransparency = true; tiA.sRGBTexture = true; tiA.SaveAndReimport(); }
            }
            ConfigureTextureImport(normalPath, isNormal: true, isSrgb: false);

            Texture2D albedo = AssetDatabase.LoadAssetAtPath<Texture2D>(albedoPath);
            Texture2D normal = AssetDatabase.LoadAssetAtPath<Texture2D>(normalPath);
            if (albedo != null)
            {
                if (mat.HasProperty("_BaseColorMap")) mat.SetTexture("_BaseColorMap", albedo);
                if (mat.HasProperty("_BaseMap")) mat.SetTexture("_BaseMap", albedo);
                if (mat.HasProperty("_MainTex")) mat.SetTexture("_MainTex", albedo);
            }
            if (normal != null)
            {
                if (mat.HasProperty("_NormalMap")) mat.SetTexture("_NormalMap", normal);
                if (mat.HasProperty("_BumpMap")) mat.SetTexture("_BumpMap", normal);
            }

            if (alphaCutout)
            {
                // HDRP Alpha Clip + Double-Sided
                if (mat.HasProperty("_AlphaCutoffEnable")) mat.SetFloat("_AlphaCutoffEnable", 1f);
                if (mat.HasProperty("_AlphaCutoff")) mat.SetFloat("_AlphaCutoff", 0.42f);
                if (mat.HasProperty("_DoubleSidedEnable")) mat.SetFloat("_DoubleSidedEnable", 1f);
                if (mat.HasProperty("_CullMode")) mat.SetFloat("_CullMode", 0f);
                if (mat.HasProperty("_Cull")) mat.SetFloat("_Cull", 0f);
                // URP / Standard Cutout fallback
                if (mat.HasProperty("_AlphaClip")) mat.SetFloat("_AlphaClip", 1f);
                if (mat.HasProperty("_Cutoff")) mat.SetFloat("_Cutoff", 0.42f);
                mat.EnableKeyword("_ALPHATEST_ON");
                mat.renderQueue = 2450;
            }

            EditorUtility.SetDirty(mat);
            return mat;
        }

        private static bool IsHdrpProject() => Shader.Find("HDRP/Lit") != null;

        private static void ConfigureLightingSettings()
        {
            var settings = new LightingSettings
            {
                bakedGI = true,
                realtimeGI = false,
                mixedBakeMode = MixedLightingMode.IndirectOnly,
                lightmapper = LightingSettings.Lightmapper.ProgressiveGPU,
                ao = true,
                aoMaxDistance = 1.4f,
                aoExponentIndirect = 1.25f,
                aoExponentDirect = 0.35f,
                lightmapResolution = 24f,
                lightmapMaxSize = 2048,
                filteringMode = LightingSettings.FilterMode.Auto
            };
            string settingsPath = AssetRoot + "/Bockenem_LightingSettings.lighting";
            AssetDatabase.CreateAsset(settings, settingsPath);
            Lightmapping.lightingSettings = settings;
        }

        private static void CreateParkLightProbes()
        {
            var go = new GameObject("Bockenem_LightProbeGroup");
            var lpg = go.AddComponent<LightProbeGroup>();
            var probes = new System.Collections.Generic.List<Vector3>();
            for (float x = -13f; x <= 9f; x += 4.4f)
            {
                for (float z = -12f; z <= 14f; z += 5.2f)
                {
                    probes.Add(new Vector3(x, 0.45f, z));
                    probes.Add(new Vector3(x, 2.65f, z));
                }
            }
            lpg.probePositions = probes.ToArray();
        }

        private static void CreateParkReflectionProbe()
        {
            var go = new GameObject("Bockenem_ReflectionProbe");
            go.transform.position = new Vector3(-1.5f, 3.2f, 1.0f);
            var rp = go.AddComponent<ReflectionProbe>();
            rp.mode = UnityEngine.Rendering.ReflectionProbeMode.Baked;
            rp.boxProjection = true;
            rp.size = new Vector3(34f, 14f, 38f);
            rp.resolution = 256;
        }

        private static void SetupSkyboxAndVolume()
        {
            if (!File.Exists(SkyboxTexPath))
            {
                Debug.LogWarning($"[BockenemMapBuilder] Skybox texture not found at {SkyboxTexPath}");
                return;
            }

            var ti = AssetImporter.GetAtPath(SkyboxTexPath) as TextureImporter;
            if (ti != null)
            {
                ti.maxTextureSize = 2048;
                ti.sRGBTexture = true;
                // In HDRP, HDRISky expects a Cubemap generated from Equirectangular (LatLong);
                // in Built-in/URP, Skybox/Panoramic expects a 2D LatLong texture.
                ti.textureShape = IsHdrpProject() ? TextureImporterShape.TextureCube : TextureImporterShape.Texture2D;
                if (IsHdrpProject())
                    ti.generateCubemap = TextureImporterGenerateCubemap.Cylindrical;
                ti.SaveAndReimport();
            }

            // 1. Standard / URP Panoramic Skybox Material (also great fallback in Scene View)
            Shader skyShader = Shader.Find("Skybox/Panoramic");
            if (!IsHdrpProject() && skyShader != null)
            {
                string matDir = AssetRoot + "/Materials";
                Directory.CreateDirectory(matDir);
                string skyMatPath = matDir + "/Mat_Bockenem_Skybox.mat";
                var skyMat = new Material(skyShader);
                Texture2D skyTex2D = AssetDatabase.LoadAssetAtPath<Texture2D>(SkyboxTexPath);
                if (skyTex2D != null) skyMat.SetTexture("_MainTex", skyTex2D);
                AssetDatabase.CreateAsset(skyMat, skyMatPath);
                RenderSettings.skybox = skyMat;
                DynamicGI.UpdateEnvironment();
            }

            // 2. HDRP Global Volume (VisualEnvironment + HDRISky + Fog + Exposure) via Reflection
            // so this script compiles cleanly in HDRP, URP, and Standard Unity projects alike!
            if (IsHdrpProject())
            {
                TryCreateHdrpSkyVolume();
            }
        }

        private static void TryCreateHdrpSkyVolume()
        {
            try
            {
                Type? volumeType = FindType("UnityEngine.Rendering.Volume");
                Type? profileType = FindType("UnityEngine.Rendering.VolumeProfile");
                Type? visEnvType = FindType("UnityEngine.Rendering.HighDefinition.VisualEnvironment");
                Type? hdriSkyType = FindType("UnityEngine.Rendering.HighDefinition.HDRISky");
                Type? fogType = FindType("UnityEngine.Rendering.HighDefinition.Fog");
                Type? exposureType = FindType("UnityEngine.Rendering.HighDefinition.Exposure");
                if (volumeType == null || profileType == null || visEnvType == null || hdriSkyType == null) return;

                var volGo = new GameObject("Bockenem_HDRP_GlobalVolume");
                Component volComp = volGo.AddComponent(volumeType);
                volumeType.GetProperty("isGlobal")?.SetValue(volComp, true);

                ScriptableObject profile = ScriptableObject.CreateInstance(profileType);
                string profilePath = AssetRoot + "/Bockenem_HDRP_Profile.asset";
                AssetDatabase.CreateAsset(profile, profilePath);

                MethodInfo? addMethod = profileType.GetMethod("Add", new[] { typeof(Type), typeof(bool) });
                if (addMethod != null)
                {
                    // VisualEnvironment -> skyType = HDRISky (1)
                    object? visEnv = addMethod.Invoke(profile, new object[] { visEnvType, true });
                    SetVolumeParam(visEnv, "skyType", 1);

                    // HDRISky -> hdriSky = our 360 cubemap, exposure = 11 EV (daylight)
                    object? hdriSky = addMethod.Invoke(profile, new object[] { hdriSkyType, true });
                    Cubemap? skyCube = AssetDatabase.LoadAssetAtPath<Cubemap>(SkyboxTexPath);
                    if (skyCube != null) SetVolumeParam(hdriSky, "hdriSky", skyCube);
                    SetVolumeParam(hdriSky, "exposure", 11.0f);

                    // Subtle afternoon atmospheric fog
                    if (fogType != null)
                    {
                        object? fog = addMethod.Invoke(profile, new object[] { fogType, true });
                        SetVolumeParam(fog, "enabled", true);
                        SetVolumeParam(fog, "meanFreePath", 450.0f);
                    }

                    // Fixed daylight exposure so park never blows out white or goes pitch dark
                    if (exposureType != null)
                    {
                        object? exp = addMethod.Invoke(profile, new object[] { exposureType, true });
                        SetVolumeParam(exp, "fixedExposure", 13.0f);
                    }
                }

                volumeType.GetProperty("sharedProfile")?.SetValue(volComp, profile);
                EditorUtility.SetDirty(profile);
                AssetDatabase.SaveAssets();
                Debug.Log("[BockenemMapBuilder] Created HDRP Global Volume with 360 HDRISky + Fog + Daylight Exposure.");
            }
            catch (Exception ex)
            {
                Debug.LogWarning($"[BockenemMapBuilder] HDRP Volume setup skipped ({ex.Message}). You can assign bockenem_skybox.png manually to your HDRI Sky Volume.");
            }
        }

        private static void SetVolumeParam(object? component, string fieldName, object value)
        {
            if (component == null) return;
            FieldInfo? fi = component.GetType().GetField(fieldName, BindingFlags.Public | BindingFlags.Instance);
            object? param = fi?.GetValue(component);
            if (param == null) return;
            param.GetType().GetProperty("overrideState")?.SetValue(param, true);
            param.GetType().GetProperty("value")?.SetValue(param, value);
        }

        private static Type? FindType(string fullName)
        {
            foreach (Assembly asm in AppDomain.CurrentDomain.GetAssemblies())
            {
                Type? t = asm.GetType(fullName);
                if (t != null) return t;
            }
            return null;
        }

        private static Shader FindLitShader()
        {
            return Shader.Find("HDRP/Lit")
                ?? Shader.Find("Universal Render Pipeline/Lit")
                ?? Shader.Find("Standard");
        }

        private static Material CreateSimpleMaterial(string name, Color color, float metallic, float smoothness)
        {
            string matDir = AssetRoot + "/Materials";
            Directory.CreateDirectory(matDir);
            string matPath = $"{matDir}/{name}.mat";

            var mat = new Material(FindLitShader());
            if (mat.HasProperty("_BaseColor")) mat.SetColor("_BaseColor", color);
            if (mat.HasProperty("_Color")) mat.SetColor("_Color", color);
            if (mat.HasProperty("_Metallic")) mat.SetFloat("_Metallic", metallic);
            if (mat.HasProperty("_Smoothness")) mat.SetFloat("_Smoothness", smoothness);
            if (mat.HasProperty("_Glossiness")) mat.SetFloat("_Glossiness", smoothness);

            AssetDatabase.CreateAsset(mat, matPath);
            return mat;
        }

        private static Material CreatePbrMaterial(string name, string texPrefix, Vector2 tiling, float metallic, float smoothness)
        {
            Material mat = CreateSimpleMaterial(name, Color.white, metallic, smoothness);

            string albedoPath = $"{TexDir}/{texPrefix}_albedo.png";
            string normalPath = $"{TexDir}/{texPrefix}_normal.png";
            string maskPath = $"{TexDir}/{texPrefix}_hdrp_maskmap.png";

            ConfigureTextureImport(normalPath, isNormal: true, isSrgb: false);
            ConfigureTextureImport(maskPath, isNormal: false, isSrgb: false);

            Texture2D albedo = AssetDatabase.LoadAssetAtPath<Texture2D>(albedoPath);
            Texture2D normal = AssetDatabase.LoadAssetAtPath<Texture2D>(normalPath);
            Texture2D mask = AssetDatabase.LoadAssetAtPath<Texture2D>(maskPath);

            if (albedo != null)
            {
                if (mat.HasProperty("_BaseColorMap")) { mat.SetTexture("_BaseColorMap", albedo); mat.SetTextureScale("_BaseColorMap", tiling); }
                if (mat.HasProperty("_BaseMap")) { mat.SetTexture("_BaseMap", albedo); mat.SetTextureScale("_BaseMap", tiling); }
                if (mat.HasProperty("_MainTex")) { mat.SetTexture("_MainTex", albedo); mat.SetTextureScale("_MainTex", tiling); }
            }
            if (normal != null)
            {
                if (mat.HasProperty("_NormalMap")) { mat.SetTexture("_NormalMap", normal); mat.SetTextureScale("_NormalMap", tiling); }
                if (mat.HasProperty("_BumpMap")) { mat.SetTexture("_BumpMap", normal); mat.SetTextureScale("_BumpMap", tiling); }
            }
            if (mask != null && mat.HasProperty("_MaskMap"))
            {
                mat.SetTexture("_MaskMap", mask);
                mat.SetTextureScale("_MaskMap", tiling);
            }

            EditorUtility.SetDirty(mat);
            return mat;
        }

        private static void ConfigureTextureImport(string assetPath, bool isNormal, bool isSrgb)
        {
            var ti = AssetImporter.GetAtPath(assetPath) as TextureImporter;
            if (ti == null) return;
            ti.textureType = isNormal ? TextureImporterType.NormalMap : TextureImporterType.Default;
            ti.sRGBTexture = isSrgb;
            ti.SaveAndReimport();
        }
    }
}
