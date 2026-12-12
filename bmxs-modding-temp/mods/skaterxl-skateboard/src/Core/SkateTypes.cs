using System;

namespace Luuke42.SkaterXLBoard.Core
{
    public enum Stance
    {
        Regular, // Left foot front, Right foot back
        Goofy    // Right foot front, Left foot back
    }

    public enum SkateState
    {
        Rolling,
        Crouching,
        Manual,
        NoseManual,
        Airborne,
        Grinding
    }

    public enum PopType
    {
        None,
        Ollie,
        Nollie
    }

    public enum GrindType
    {
        None,
        FiftyFifty,
        FiveOh,
        Nosegrind,
        Boardslide,
        Lipslide,
        Crooked,
        Feeble,
        Smith
    }

    /// <summary>Engine-agnostic 3D vector so Core physics stays independent of UnityEngine.</summary>
    public struct Vec3
    {
        public float X;
        public float Y;
        public float Z;

        public Vec3(float x, float y, float z)
        {
            X = x;
            Y = y;
            Z = z;
        }

        public static Vec3 Zero => new Vec3(0f, 0f, 0f);
        public static Vec3 Up => new Vec3(0f, 1f, 0f);
        public static Vec3 Forward => new Vec3(0f, 0f, 1f);
        public static Vec3 Right => new Vec3(1f, 0f, 0f);

        public float Magnitude => MathF.Sqrt(X * X + Y * Y + Z * Z);
        public float SqrMagnitude => X * X + Y * Y + Z * Z;

        public Vec3 Normalized
        {
            get
            {
                float m = Magnitude;
                return m > 1e-6f ? new Vec3(X / m, Y / m, Z / m) : Zero;
            }
        }

        public static float Dot(Vec3 a, Vec3 b) => a.X * b.X + a.Y * b.Y + a.Z * b.Z;

        public static Vec3 Cross(Vec3 a, Vec3 b) => new Vec3(
            a.Y * b.Z - a.Z * b.Y,
            a.Z * b.X - a.X * b.Z,
            a.X * b.Y - a.Y * b.X
        );

        public static Vec3 ProjectOnPlane(Vec3 v, Vec3 planeNormal)
        {
            float d = Dot(v, planeNormal);
            return new Vec3(v.X - planeNormal.X * d, v.Y - planeNormal.Y * d, v.Z - planeNormal.Z * d);
        }

        public static Vec3 Lerp(Vec3 a, Vec3 b, float t)
        {
            t = Math.Clamp(t, 0f, 1f);
            return new Vec3(a.X + (b.X - a.X) * t, a.Y + (b.Y - a.Y) * t, a.Z + (b.Z - a.Z) * t);
        }

        public static Vec3 operator +(Vec3 a, Vec3 b) => new Vec3(a.X + b.X, a.Y + b.Y, a.Z + b.Z);
        public static Vec3 operator -(Vec3 a, Vec3 b) => new Vec3(a.X - b.X, a.Y - b.Y, a.Z - b.Z);
        public static Vec3 operator -(Vec3 a) => new Vec3(-a.X, -a.Y, -a.Z);
        public static Vec3 operator *(Vec3 a, float s) => new Vec3(a.X * s, a.Y * s, a.Z * s);
        public static Vec3 operator *(float s, Vec3 a) => new Vec3(a.X * s, a.Y * s, a.Z * s);
    }

    /// <summary>Raw controller / keyboard snapshot fed into SkaterXLInputInterpreter each FixedUpdate.</summary>
    public struct GamepadSnapshot
    {
        public float LeftStickX;   // [-1, 1]
        public float LeftStickY;   // [-1, 1] (+1 up, -1 down)
        public float RightStickX;  // [-1, 1]
        public float RightStickY;  // [-1, 1]
        public float LeftTrigger;  // [0, 1]
        public float RightTrigger; // [0, 1]
        public bool LeftStickClick;
        public bool RightStickClick;
        public bool PushRegularPressed;
        public bool PushMongoPressed;
        public bool BrakeHeld;
        public bool ManualModifierHeld;
        public bool NoseManualModifierHeld;
    }

    /// <summary>Interpreted high-level SkaterXL action commands for the current frame.</summary>
    public struct SkateControlCommand
    {
        public float CarveInput;        // [-1 (left) .. +1 (right)] from LT/RT
        public float BodySpinInput;     // [-1 (CCW) .. +1 (CW)] in air from LT/RT
        public float CrouchDepth;       // [0 .. 1]
        public bool HighPopLoaded;      // Both sticks loaded (SkaterXL high-pop)
        public PopType TriggeredPop;    // Pop fired on this tick
        public float PopPower;          // [0 .. 1]
        public float FlipAngularVel;    // deg/s roll (kickflip / heelflip)
        public float ScoopAngularVel;   // deg/s yaw (shuvit / 360 flip)
        public float PitchKickVel;      // deg/s initial nose/tail pop pitch
        public float ManualTiltTarget;  // [-1 (nose) .. +1 (tail)] when in manual range
        public bool WantsManual;
        public bool WantsNoseManual;
        public bool CatchFrontFoot;
        public bool CatchBackFoot;
        public bool PushRegular;
        public bool PushMongo;
        public bool BrakeHeld;
    }

    /// <summary>Ground and grind contact sample supplied by the Unity runtime raycaster.</summary>
    public struct WorldContactInfo
    {
        public bool Grounded;
        public Vec3 GroundPoint;
        public Vec3 GroundNormal;
        public float GroundDistance;

        public bool NearGrindEdge;
        public Vec3 GrindPoint;
        public Vec3 GrindTangent;
        public Vec3 GrindNormal;
    }

    /// <summary>Full simulated state of the skateboard & rider body.</summary>
    public struct BoardPhysicsState
    {
        public Vec3 Position;
        public Vec3 Velocity;
        public Vec3 SurfaceNormal;

        public float HeadingDeg;        // Skater travel/body yaw in world XZ
        public float BoardLocalYawDeg;  // Board shuvit rotation relative to rider heading
        public float BoardLocalPitchDeg;// Ollie / manual pitch (+ = nose up)
        public float BoardLocalRollDeg; // Kickflip / heelflip roll

        public float BoardYawVelDeg;
        public float BoardPitchVelDeg;
        public float BoardRollVelDeg;
        public float BodyYawVelDeg;

        public SkateState State;
        public Stance BaseStance;
        public bool RidingSwitch;
        public GrindType ActiveGrind;
        public Vec3 ActiveGrindTangent;

        public float AirTime;
        public float PushCooldown;
        public float GrindLockCooldown;
        public bool CaughtMidAir;
    }
}
