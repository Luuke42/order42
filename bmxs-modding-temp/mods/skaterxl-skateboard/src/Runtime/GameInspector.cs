using System;
using System.IO;
using System.Text;
using MelonLoader;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Luuke42.SkaterXLBoard.Runtime
{
    /// <summary>
    /// Press F9 inside any BMX Streets map to dump live scene hierarchy, player/bike components,
    /// camera controllers, and grind-spline tags to UserData/SkaterXLBoard_Inspection.txt.
    /// This gives Antigravity exact class & property names for finalizing Harmony hooks.
    /// </summary>
    public static class GameInspector
    {
        public static string DumpSceneAndPlayerInfo(MelonLogger.Instance logger)
        {
            var sb = new StringBuilder();
            Scene active = SceneManager.GetActiveScene();
            sb.AppendLine("=== BMX Streets Live Scene Inspection ===");
            sb.AppendLine($"Timestamp: {DateTime.Now:yyyy-MM-dd HH:mm:ss}");
            sb.AppendLine($"Active Scene: {active.name} (path: {active.path})");
            sb.AppendLine();

            sb.AppendLine("--- Root GameObjects ---");
            foreach (GameObject root in active.GetRootGameObjects())
            {
                if (root == null) continue;
                sb.AppendLine($"[Root] {root.name} (layer={LayerMask.LayerToName(root.layer)}, tag={root.tag}, active={root.activeSelf})");
                DumpInterestingChildren(root.transform, sb, 1, 3);
            }

            sb.AppendLine();
            sb.AppendLine("--- Main Camera & Controllers ---");
            Camera? cam = Camera.main;
            if (cam != null)
            {
                sb.AppendLine($"MainCamera: {cam.gameObject.name} pos={cam.transform.position}");
                foreach (Component comp in cam.GetComponents<Component>())
                {
                    if (comp != null) sb.AppendLine($"  - {comp.GetIl2CppType().FullName}");
                }
                if (cam.transform.parent != null)
                {
                    sb.AppendLine($"Parent: {cam.transform.parent.name}");
                    foreach (Component comp in cam.transform.parent.GetComponents<Component>())
                    {
                        if (comp != null) sb.AppendLine($"  - {comp.GetIl2CppType().FullName}");
                    }
                }
            }

            string outDir = Path.Combine(MelonEnvironment.UserDataDirectory);
            Directory.CreateDirectory(outDir);
            string outPath = Path.Combine(outDir, "SkaterXLBoard_Inspection.txt");
            File.WriteAllText(outPath, sb.ToString());
            logger.Msg($"[GameInspector] Wrote inspection dump to: {outPath}");
            return outPath;
        }

        private static void DumpInterestingChildren(Transform t, StringBuilder sb, int depth, int maxDepth)
        {
            if (depth > maxDepth) return;

            string lower = t.name.ToLowerInvariant();
            bool interesting = lower.Contains("bmx")
                || lower.Contains("bike")
                || lower.Contains("rider")
                || lower.Contains("player")
                || lower.Contains("grind")
                || lower.Contains("spline")
                || lower.Contains("cam");

            if (interesting)
            {
                string indent = new string(' ', depth * 2);
                sb.AppendLine($"{indent}* {t.name} (layer={LayerMask.LayerToName(t.gameObject.layer)}, tag={t.gameObject.tag})");
                foreach (Component c in t.GetComponents<Component>())
                {
                    if (c == null) continue;
                    sb.AppendLine($"{indent}    [{c.GetIl2CppType().FullName}]");
                }
            }

            for (int i = 0; i < t.childCount; i++)
            {
                DumpInterestingChildren(t.GetChild(i), sb, depth + 1, maxDepth);
            }
        }
    }
}
