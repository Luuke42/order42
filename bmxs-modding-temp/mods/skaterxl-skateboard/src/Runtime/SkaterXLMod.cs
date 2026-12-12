using Luuke42.SkaterXLBoard.Core;
using MelonLoader;
using UnityEngine;

[assembly: MelonInfo(typeof(Luuke42.SkaterXLBoard.Runtime.SkaterXLMod), "SkaterXL Skateboard Mod", "0.1.0", "Luuke42")]
[assembly: MelonGame("Mash Games", "BMX Streets")]

namespace Luuke42.SkaterXLBoard.Runtime
{
    /// <summary>
    /// MelonLoader entry point for riding a SkaterXL-controlled skateboard inside BMX Streets.
    /// Hotkeys:
    ///   F8 - Toggle BMX <-> Skateboard mode
    ///   F7 - Toggle Regular / Goofy stance
    ///   F9 - Dump live BMX Streets scene/component info for Harmony hook wiring
    /// </summary>
    public sealed class SkaterXLMod : MelonMod
    {
        private readonly SkaterXLInputInterpreter _interpreter = new SkaterXLInputInterpreter();
        private readonly SkateboardPhysicsEngine _physics = new SkateboardPhysicsEngine();

        private BikeHandoffBridge? _handoff;
        private GameObject? _boardVisual;
        private BoardPhysicsState _boardState;
        private bool _skateboardActive;
        private Stance _preferredStance = Stance.Regular;
        private string _statusBanner = "Press F8 for Skateboard Mode | F9 to Inspect Scene";

        public override void OnInitializeMelon()
        {
            _handoff = new BikeHandoffBridge(LoggerInstance);
            LoggerInstance.Msg("SkaterXL Skateboard Mod initialized! Press F8 in-game to toggle Skateboard Mode.");
        }

        public override void OnUpdate()
        {
            if (Input.GetKeyDown(KeyCode.F9))
            {
                string path = GameInspector.DumpSceneAndPlayerInfo(LoggerInstance);
                _statusBanner = $"Dumped inspection -> {path}";
            }

            if (Input.GetKeyDown(KeyCode.F7))
            {
                _preferredStance = _preferredStance == Stance.Regular ? Stance.Goofy : Stance.Regular;
                _boardState.BaseStance = _preferredStance;
                _statusBanner = $"Stance: {_preferredStance}";
            }

            if (Input.GetKeyDown(KeyCode.F8))
            {
                ToggleSkateboardMode();
            }
        }

        public override void OnFixedUpdate()
        {
            if (!_skateboardActive || _boardVisual == null) return;

            float dt = Time.fixedDeltaTime;
            GamepadSnapshot snapshot = SampleInput();
            SkateControlCommand cmd = _interpreter.Process(in snapshot, in _boardState, dt);
            WorldContactInfo contact = ProbeWorldContact(_boardState);

            _physics.Step(ref _boardState, in cmd, in contact, dt);
            SyncVisualTransform();
            _handoff?.UpdateFollowCamera(ToUnity(_boardState.Position), _boardState.HeadingDeg, dt);
        }

        public override void OnGUI()
        {
            GUI.Box(new Rect(18, 18, 370, _skateboardActive ? 102 : 42), "SkaterXL Skateboard Mod (BMX Streets)");
            GUI.Label(new Rect(28, 38, 350, 22), _skateboardActive
                ? $"Mode: SKATEBOARD ({_boardState.BaseStance}{(_boardState.RidingSwitch ? " / Switch" : "")}) | State: {_boardState.State}"
                : _statusBanner);

            if (_skateboardActive)
            {
                float speedKmh = _boardState.Velocity.Magnitude * 3.6f;
                GUI.Label(new Rect(28, 60, 350, 22), $"Speed: {speedKmh:F1} km/h  |  Trick: {_physics.Tricks.LastTrickDisplay}");
                GUI.Label(new Rect(28, 82, 350, 22), "F8: Back to BMX  |  F7: Switch Stance  |  F9: Inspect Scene");
            }
        }

        private void ToggleSkateboardMode()
        {
            if (!_skateboardActive)
            {
                if (_handoff != null && _handoff.TryEnterSkateboardMode(out Vector3 spawnPos, out float headingDeg))
                {
                    _boardState = _physics.CreateInitialState(FromUnity(spawnPos), headingDeg, _preferredStance);
                    if (_boardVisual == null)
                        _boardVisual = ProceduralSkateboardVisual.CreateSkateboardRoot();
                    _boardVisual.SetActive(true);
                    SyncVisualTransform();
                    _skateboardActive = true;
                    LoggerInstance.Msg("Entered SkaterXL Skateboard Mode.");
                }
            }
            else
            {
                _skateboardActive = false;
                if (_boardVisual != null) _boardVisual.SetActive(false);
                _handoff?.ExitSkateboardMode(ToUnity(_boardState.Position));
                LoggerInstance.Msg("Returned to BMX Mode.");
            }
        }

        private void SyncVisualTransform()
        {
            if (_boardVisual == null) return;

            _boardVisual.transform.position = ToUnity(_boardState.Position);
            Vector3 up = ToUnity(_boardState.SurfaceNormal);
            Vector3 fwd = Vector3.ProjectOnPlane(
                Quaternion.Euler(0f, _boardState.HeadingDeg, 0f) * Vector3.forward,
                up
            ).normalized;
            if (fwd.sqrMagnitude < 1e-4f) fwd = Vector3.forward;

            Quaternion baseRot = Quaternion.LookRotation(fwd, up);
            Quaternion trickRot = Quaternion.Euler(
                -_boardState.BoardLocalPitchDeg,
                _boardState.BoardLocalYawDeg,
                _boardState.BoardLocalRollDeg
            );
            _boardVisual.transform.rotation = baseRot * trickRot;
        }

        private static WorldContactInfo ProbeWorldContact(in BoardPhysicsState state)
        {
            var info = new WorldContactInfo();
            Vector3 origin = ToUnity(state.Position) + Vector3.up * 0.25f;

            if (Physics.Raycast(origin, Vector3.down, out RaycastHit hit, 0.75f))
            {
                info.Grounded = true;
                info.GroundPoint = FromUnity(hit.point);
                info.GroundNormal = FromUnity(hit.normal);
                info.GroundDistance = Mathf.Max(0f, hit.distance - 0.25f);

                // Heuristic grind detection on rails/copings/ledges until wired directly to BMX Streets grind splines
                string hitName = hit.collider != null ? hit.collider.gameObject.name.ToLowerInvariant() : "";
                if (hitName.Contains("rail") || hitName.Contains("coping") || hitName.Contains("grind") || hitName.Contains("ledge"))
                {
                    info.NearGrindEdge = true;
                    info.GrindPoint = FromUnity(hit.point);
                    info.GrindNormal = FromUnity(hit.normal);
                    Vector3 railDir = hit.collider!.transform.forward;
                    info.GrindTangent = FromUnity(railDir);
                }
            }

            return info;
        }

        private static GamepadSnapshot SampleInput()
        {
            // Reads standard Unity legacy axes + keyboard fallback so it works with both Xbox/DualSense & keyboard
            float lx = SafeAxis("Horizontal");
            float ly = SafeAxis("Vertical");
            float rx = SafeAxis("RightStickHorizontal");
            float ry = SafeAxis("RightStickVertical");
            float lt = Mathf.Clamp01(SafeAxis("LeftTrigger"));
            float rt = Mathf.Clamp01(SafeAxis("RightTrigger"));

            // Keyboard fallback for testing without a gamepad
            if (Input.GetKey(KeyCode.A)) lx = -1f;
            if (Input.GetKey(KeyCode.D)) lx = 1f;
            if (Input.GetKey(KeyCode.W)) ly = 1f;
            if (Input.GetKey(KeyCode.S)) ly = -1f;

            if (Input.GetKey(KeyCode.LeftArrow)) rx = -1f;
            if (Input.GetKey(KeyCode.RightArrow)) rx = 1f;
            if (Input.GetKey(KeyCode.UpArrow)) ry = 1f;
            if (Input.GetKey(KeyCode.DownArrow)) ry = -1f;

            if (Input.GetKey(KeyCode.Q)) lt = 1f;
            if (Input.GetKey(KeyCode.E)) rt = 1f;

            return new GamepadSnapshot
            {
                LeftStickX = lx,
                LeftStickY = ly,
                RightStickX = rx,
                RightStickY = ry,
                LeftTrigger = lt,
                RightTrigger = rt,
                LeftStickClick = Input.GetKey(KeyCode.JoystickButton8) || Input.GetKey(KeyCode.Space),
                RightStickClick = Input.GetKey(KeyCode.JoystickButton9) || Input.GetKey(KeyCode.Space),
                PushRegularPressed = Input.GetKeyDown(KeyCode.JoystickButton0) || Input.GetKeyDown(KeyCode.LeftShift),
                PushMongoPressed = Input.GetKeyDown(KeyCode.JoystickButton2) || Input.GetKeyDown(KeyCode.LeftControl),
                BrakeHeld = Input.GetKey(KeyCode.JoystickButton1) || Input.GetKey(KeyCode.C),
                ManualModifierHeld = Input.GetKey(KeyCode.R),
                NoseManualModifierHeld = Input.GetKey(KeyCode.F)
            };
        }

        private static float SafeAxis(string name)
        {
            try { return Input.GetAxisRaw(name); }
            catch { return 0f; }
        }

        private static Vector3 ToUnity(Vec3 v) => new Vector3(v.X, v.Y, v.Z);
        private static Vec3 FromUnity(Vector3 v) => new Vec3(v.x, v.y, v.z);
    }
}
