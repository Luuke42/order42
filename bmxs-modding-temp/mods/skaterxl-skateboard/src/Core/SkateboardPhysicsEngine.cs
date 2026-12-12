using System;

namespace Luuke42.SkaterXLBoard.Core
{
    /// <summary>
    /// Core SkaterXL-style skateboard physics step.
    /// Engine-agnostic: receives WorldContactInfo from Unity raycasts and updates BoardPhysicsState.
    /// </summary>
    public sealed class SkateboardPhysicsEngine
    {
        // Tuned to realistic street/park feel (meters & seconds)
        public float Gravity = 14.8f;              // Slightly snappier than 9.81 (matches SkaterXL XXL realism presets)
        public float BasePopVelocity = 4.65f;      // m/s vertical impulse on standard ollie
        public float PushImpulse = 2.6f;           // m/s added per push
        public float MaxPushSpeed = 9.2f;          // m/s top flatground push speed
        public float RollingDrag = 0.22f;          // Smooth urethane roll resistance
        public float BrakeDecel = 8.5f;            // m/s^2 powerslide / heel brake
        public float CarveYawRateDeg = 135f;       // deg/s truck carve rate at full LT/RT
        public float AirSpinRateDeg = 275f;        // deg/s body spin rate in air
        public float GrindFriction = 0.35f;        // Waxed steel/ledge grind deceleration
        public float RideHeight = 0.105f;          // Deck center height above ground (54mm wheels + trucks)

        public TrickDetector Tricks { get; } = new TrickDetector();

        public BoardPhysicsState CreateInitialState(Vec3 startPos, float startHeadingDeg, Stance stance = Stance.Regular)
        {
            return new BoardPhysicsState
            {
                Position = startPos,
                Velocity = Vec3.Zero,
                SurfaceNormal = Vec3.Up,
                HeadingDeg = startHeadingDeg,
                State = SkateState.Rolling,
                BaseStance = stance
            };
        }

        public void Step(
            ref BoardPhysicsState s,
            in SkateControlCommand cmd,
            in WorldContactInfo contact,
            float dt)
        {
            if (dt <= 1e-5f) return;

            if (s.PushCooldown > 0f) s.PushCooldown = MathF.Max(0f, s.PushCooldown - dt);
            if (s.GrindLockCooldown > 0f) s.GrindLockCooldown = MathF.Max(0f, s.GrindLockCooldown - dt);

            // Handle pop trigger from any grounded / manual / grinding state
            if (cmd.TriggeredPop != PopType.None && s.State != SkateState.Airborne)
            {
                ExecutePop(ref s, cmd, contact);
            }

            switch (s.State)
            {
                case SkateState.Rolling:
                case SkateState.Crouching:
                case SkateState.Manual:
                case SkateState.NoseManual:
                    StepGrounded(ref s, cmd, contact, dt);
                    break;

                case SkateState.Grinding:
                    StepGrinding(ref s, cmd, contact, dt);
                    break;

                case SkateState.Airborne:
                    StepAirborne(ref s, cmd, contact, dt);
                    break;
            }
        }

        private void ExecutePop(ref BoardPhysicsState s, in SkateControlCommand cmd, in WorldContactInfo contact)
        {
            Vec3 popNormal = contact.Grounded ? contact.GroundNormal : Vec3.Up;
            float popSpeed = BasePopVelocity * cmd.PopPower;

            // Exit grind with a small lateral pop nudge if LT/RT is held
            if (s.State == SkateState.Grinding)
            {
                s.GrindLockCooldown = 0.28f;
                Vec3 right = GetRightVector(s.HeadingDeg);
                s.Velocity = s.Velocity + right * (cmd.CarveInput * 1.4f);
                Tricks.OnExitGrind(s.ActiveGrind);
                s.ActiveGrind = GrindType.None;
            }

            s.Velocity = s.Velocity + popNormal * popSpeed;
            s.BoardRollVelDeg = cmd.FlipAngularVel;
            s.BoardYawVelDeg = cmd.ScoopAngularVel;
            s.BoardPitchVelDeg = cmd.PitchKickVel;
            s.BodyYawVelDeg = cmd.BodySpinInput * AirSpinRateDeg * 0.7f;

            s.State = SkateState.Airborne;
            s.AirTime = 0f;
            s.CaughtMidAir = false;

            Tricks.OnPop(cmd.TriggeredPop, s.RidingSwitch);
        }

        private void StepGrounded(
            ref BoardPhysicsState s,
            in SkateControlCommand cmd,
            in WorldContactInfo contact,
            float dt)
        {
            if (!contact.Grounded)
            {
                s.State = SkateState.Airborne;
                s.AirTime = 0f;
                return;
            }

            s.SurfaceNormal = Vec3.Lerp(s.SurfaceNormal, contact.GroundNormal, 14f * dt).Normalized;

            // Update manual / crouch / rolling sub-state
            if (cmd.CrouchDepth > 0.1f)
                s.State = SkateState.Crouching;
            else if (cmd.WantsManual)
                s.State = SkateState.Manual;
            else if (cmd.WantsNoseManual)
                s.State = SkateState.NoseManual;
            else
                s.State = SkateState.Rolling;

            // Truck carving (scaled gently with speed so you don't spin in place at 0 speed)
            float horizSpeed = MathF.Sqrt(s.Velocity.X * s.Velocity.X + s.Velocity.Z * s.Velocity.Z);
            float speedTurnScale = Math.Clamp(horizSpeed / 2.2f, 0.25f, 1.15f);
            s.HeadingDeg = WrapAngle(s.HeadingDeg + cmd.CarveInput * CarveYawRateDeg * speedTurnScale * dt);

            Vec3 forward = Vec3.ProjectOnPlane(GetForwardVector(s.HeadingDeg), s.SurfaceNormal).Normalized;

            // Pushing (Regular or Mongo)
            if ((cmd.PushRegular || cmd.PushMongo) && s.PushCooldown <= 0f)
            {
                if (horizSpeed < MaxPushSpeed)
                {
                    s.Velocity = s.Velocity + forward * PushImpulse;
                }
                s.PushCooldown = 0.52f;
            }

            // Gravity projection along ramp / transition slope
            Vec3 slopeGravity = Vec3.ProjectOnPlane(new Vec3(0f, -Gravity, 0f), s.SurfaceNormal);
            s.Velocity = s.Velocity + slopeGravity * dt;

            // Align horizontal velocity smoothly toward carved truck heading (grip wheels!)
            float currentSpeed = Vec3.Dot(s.Velocity, forward);
            Vec3 alignedVel = forward * currentSpeed;
            s.Velocity = Vec3.Lerp(s.Velocity, alignedVel, 8.5f * dt);

            // Drag & brake
            float decel = cmd.BrakeHeld ? BrakeDecel : RollingDrag;
            float speedMag = s.Velocity.Magnitude;
            if (speedMag > 1e-4f)
            {
                float newMag = MathF.Max(0f, speedMag - decel * dt);
                s.Velocity = s.Velocity * (newMag / speedMag);
            }

            // Integrate position & snap cleanly onto ground height
            s.Position = s.Position + s.Velocity * dt;
            s.Position.Y = contact.GroundPoint.Y + RideHeight;

            // Board orientation smoothly levels on ground (or holds manual pitch)
            float targetPitch = s.State == SkateState.Manual ? 17f : (s.State == SkateState.NoseManual ? -17f : 0f);
            s.BoardLocalPitchDeg = LerpAngle(s.BoardLocalPitchDeg, targetPitch, 14f * dt);
            s.BoardLocalRollDeg = LerpAngle(s.BoardLocalRollDeg, cmd.CarveInput * 10f, 12f * dt);
            s.BoardLocalYawDeg = LerpAngle(s.BoardLocalYawDeg, 0f, 15f * dt);
        }

        private void StepGrinding(
            ref BoardPhysicsState s,
            in SkateControlCommand cmd,
            in WorldContactInfo contact,
            float dt)
        {
            if (!contact.NearGrindEdge)
            {
                // Reached end of rail/ledge -> drop cleanly into air
                Tricks.OnExitGrind(s.ActiveGrind);
                s.ActiveGrind = GrindType.None;
                s.State = SkateState.Airborne;
                s.AirTime = 0f;
                return;
            }

            Vec3 tangent = contact.GrindTangent.Normalized;
            if (Vec3.Dot(tangent, s.Velocity) < 0f) tangent = -tangent;

            float alongSpeed = Vec3.Dot(s.Velocity, tangent);
            alongSpeed = MathF.Max(0f, alongSpeed - GrindFriction * dt);
            // Slope assist along down-rails / hubbas
            alongSpeed += Vec3.Dot(new Vec3(0f, -Gravity, 0f), tangent) * dt;

            s.Velocity = tangent * alongSpeed;
            s.Position = contact.GrindPoint + contact.GrindNormal * (RideHeight * 0.85f);
            s.Position = s.Position + s.Velocity * dt;

            // Slow exit if speed drops near zero
            if (alongSpeed < 0.35f)
            {
                Tricks.OnExitGrind(s.ActiveGrind);
                s.ActiveGrind = GrindType.None;
                s.State = SkateState.Airborne;
                s.GrindLockCooldown = 0.3f;
            }
        }

        private void StepAirborne(
            ref BoardPhysicsState s,
            in SkateControlCommand cmd,
            in WorldContactInfo contact,
            float dt)
        {
            s.AirTime += dt;

            // Apply gravity & integrate position
            s.Velocity.Y -= Gravity * dt;
            s.Position = s.Position + s.Velocity * dt;

            // Body rotation from LT/RT triggers
            float targetBodyVel = cmd.BodySpinInput * AirSpinRateDeg;
            s.BodyYawVelDeg = s.BodyYawVelDeg + (targetBodyVel - s.BodyYawVelDeg) * Math.Min(1f, 7f * dt);
            float dBodyYaw = s.BodyYawVelDeg * dt;
            s.HeadingDeg = WrapAngle(s.HeadingDeg + dBodyYaw);

            // Board catch mechanic: locks deck rotation under feet like SkaterXL
            if (cmd.CatchFrontFoot || cmd.CatchBackFoot)
            {
                s.CaughtMidAir = true;
            }

            if (s.CaughtMidAir)
            {
                s.BoardRollVelDeg *= MathF.Max(0f, 1f - 18f * dt);
                s.BoardYawVelDeg *= MathF.Max(0f, 1f - 18f * dt);
                s.BoardPitchVelDeg *= MathF.Max(0f, 1f - 14f * dt);

                // Snap roll cleanly to nearest 360 (wheels down) and yaw to nearest 180
                float nearestRoll = MathF.Round(s.BoardLocalRollDeg / 360f) * 360f;
                float nearestYaw = MathF.Round(s.BoardLocalYawDeg / 180f) * 180f;
                s.BoardLocalRollDeg = Lerp(s.BoardLocalRollDeg, nearestRoll, 16f * dt);
                s.BoardLocalYawDeg = Lerp(s.BoardLocalYawDeg, nearestYaw, 16f * dt);
                s.BoardLocalPitchDeg = Lerp(s.BoardLocalPitchDeg, 0f, 12f * dt);
            }
            else
            {
                float dRoll = s.BoardRollVelDeg * dt;
                float dYaw = s.BoardYawVelDeg * dt;
                float dPitch = s.BoardPitchVelDeg * dt;

                s.BoardLocalRollDeg += dRoll;
                s.BoardLocalYawDeg += dYaw;
                s.BoardLocalPitchDeg = Math.Clamp(s.BoardLocalPitchDeg + dPitch, -45f, 45f);
                // Natural apex leveling of ollie pitch (nose levels out at peak like a real ollie!)
                s.BoardPitchVelDeg -= s.BoardLocalPitchDeg * 14f * dt;
                s.BoardPitchVelDeg *= MathF.Max(0f, 1f - 3.5f * dt);

                Tricks.AccumulateAirRotation(dRoll, dYaw, dBodyYaw);
            }

            // Check grind lock when descending near a rail / ledge spline
            if (s.Velocity.Y <= 0.6f && s.GrindLockCooldown <= 0f && contact.NearGrindEdge && s.AirTime > 0.08f)
            {
                LockIntoGrind(ref s, contact);
                return;
            }

            // Landing detection
            if (contact.Grounded && s.Velocity.Y <= 0f && contact.GroundDistance <= RideHeight + 0.08f)
            {
                // Flip stance if body rotated ~180 deg odd multiple
                int halfBodyTurns = (int)MathF.Round(Tricks.AccumulatedBodyYawDeg / 180f);
                if (Math.Abs(halfBodyTurns) % 2 == 1)
                {
                    s.RidingSwitch = !s.RidingSwitch;
                }

                Tricks.OnLand();
                s.Position.Y = contact.GroundPoint.Y + RideHeight;
                s.Velocity = Vec3.ProjectOnPlane(s.Velocity, contact.GroundNormal);
                s.SurfaceNormal = contact.GroundNormal;
                s.BoardLocalRollDeg = 0f;
                s.BoardLocalYawDeg = 0f;
                s.BoardLocalPitchDeg = 0f;
                s.BoardRollVelDeg = 0f;
                s.BoardYawVelDeg = 0f;
                s.BoardPitchVelDeg = 0f;
                s.State = SkateState.Rolling;
            }
        }

        private void LockIntoGrind(ref BoardPhysicsState s, in WorldContactInfo contact)
        {
            Vec3 tangent = contact.GrindTangent.Normalized;
            if (Vec3.Dot(tangent, s.Velocity) < 0f) tangent = -tangent;

            Vec3 boardFwd = GetForwardVector(s.HeadingDeg + s.BoardLocalYawDeg);
            float dot = MathF.Abs(Vec3.Dot(boardFwd, tangent));

            // Classify grind based on board angle vs rail tangent & pitch
            GrindType grind;
            if (dot < 0.45f)
            {
                grind = GrindType.Boardslide;
            }
            else if (s.BoardLocalPitchDeg > 10f)
            {
                grind = GrindType.FiveOh;
            }
            else if (s.BoardLocalPitchDeg < -10f)
            {
                grind = dot < 0.85f ? GrindType.Crooked : GrindType.Nosegrind;
            }
            else
            {
                grind = GrindType.FiftyFifty;
            }

            s.State = SkateState.Grinding;
            s.ActiveGrind = grind;
            s.ActiveGrindTangent = tangent;
            s.BoardRollVelDeg = 0f;
            s.BoardYawVelDeg = 0f;
            s.BoardLocalRollDeg = 0f;
            s.Position = contact.GrindPoint + contact.GrindNormal * (RideHeight * 0.85f);

            float speed = MathF.Max(2.0f, s.Velocity.Magnitude);
            s.Velocity = tangent * speed;
            Tricks.OnEnterGrind(grind);
        }

        public static Vec3 GetForwardVector(float headingDeg)
        {
            float rad = headingDeg * (MathF.PI / 180f);
            return new Vec3(MathF.Sin(rad), 0f, MathF.Cos(rad));
        }

        public static Vec3 GetRightVector(float headingDeg)
        {
            float rad = headingDeg * (MathF.PI / 180f);
            return new Vec3(MathF.Cos(rad), 0f, -MathF.Sin(rad));
        }

        private static float WrapAngle(float deg)
        {
            deg %= 360f;
            if (deg > 180f) deg -= 360f;
            if (deg < -180f) deg += 360f;
            return deg;
        }

        private static float Lerp(float a, float b, float t) => a + (b - a) * Math.Clamp(t, 0f, 1f);

        private static float LerpAngle(float a, float b, float t)
        {
            float diff = WrapAngle(b - a);
            return a + diff * Math.Clamp(t, 0f, 1f);
        }
    }
}
