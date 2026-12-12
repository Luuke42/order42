using MelonLoader;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace Luuke42.SkaterXLBoard.Runtime
{
    /// <summary>
    /// Isolates all BMX Streets game-specific object references in one place.
    /// After pressing F9 on the gaming PC (see GameInspector), replace the heuristic
    /// lookups here with exact Harmony patches against BMX Streets' Il2CppAssemblies.
    /// </summary>
    public sealed class BikeHandoffBridge
    {
        private readonly MelonLogger.Instance _logger;
        private GameObject? _cachedBikeRoot;
        private Transform? _cameraRig;
        private bool _suspended;

        public BikeHandoffBridge(MelonLogger.Instance logger)
        {
            _logger = logger;
        }

        public bool TryEnterSkateboardMode(out Vector3 spawnPosition, out float spawnHeadingDeg)
        {
            spawnPosition = Vector3.zero;
            spawnHeadingDeg = 0f;

            _cachedBikeRoot = FindBikeRoot();
            Camera? cam = Camera.main;
            _cameraRig = cam != null ? cam.transform : null;

            if (_cachedBikeRoot != null)
            {
                spawnPosition = _cachedBikeRoot.transform.position + Vector3.up * 0.25f;
                spawnHeadingDeg = _cachedBikeRoot.transform.eulerAngles.y;

                // Park / hide the BMX bike while riding the skateboard
                _cachedBikeRoot.SetActive(false);
                _suspended = true;
                _logger.Msg($"[BikeHandoffBridge] Suspended '{_cachedBikeRoot.name}' at {spawnPosition}.");
                return true;
            }

            if (cam != null)
            {
                spawnPosition = cam.transform.position + cam.transform.forward * 2.5f;
                spawnHeadingDeg = cam.transform.eulerAngles.y;
                _logger.Warning("[BikeHandoffBridge] Bike root not auto-detected; spawning near MainCamera. Press F9 to inspect exact object names.");
                return true;
            }

            return false;
        }

        public void ExitSkateboardMode(Vector3 currentBoardPos)
        {
            if (_suspended && _cachedBikeRoot != null)
            {
                _cachedBikeRoot.transform.position = currentBoardPos + Vector3.up * 0.35f;
                _cachedBikeRoot.SetActive(true);
                _suspended = false;
                _logger.Msg("[BikeHandoffBridge] Restored BMX bike.");
            }
        }

        public void UpdateFollowCamera(Vector3 boardPos, float headingDeg, float dt)
        {
            if (_cameraRig == null) return;

            // Low SkaterXL-style fisheye follow camera behind & slightly offset from skater
            Quaternion headingRot = Quaternion.Euler(0f, headingDeg, 0f);
            Vector3 desiredPos = boardPos + headingRot * new Vector3(0.35f, 1.15f, -2.65f);
            Vector3 lookTarget = boardPos + Vector3.up * 0.65f;

            _cameraRig.position = Vector3.Lerp(_cameraRig.position, desiredPos, Mathf.Clamp01(10f * dt));
            _cameraRig.rotation = Quaternion.Slerp(
                _cameraRig.rotation,
                Quaternion.LookRotation((lookTarget - _cameraRig.position).normalized, Vector3.up),
                Mathf.Clamp01(12f * dt)
            );
        }

        private static GameObject? FindBikeRoot()
        {
            Scene active = SceneManager.GetActiveScene();
            foreach (GameObject root in active.GetRootGameObjects())
            {
                if (root == null) continue;
                string lower = root.name.ToLowerInvariant();
                if (lower.Contains("player") || lower.Contains("bmx") || lower.Contains("rider"))
                    return root;
            }
            return null;
        }
    }
}
