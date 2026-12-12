using System;

namespace Luuke42.SkaterXLBoard.Core
{
    /// <summary>
    /// Faithful SkaterXL dual-stick input interpreter.
    ///
    /// Core principles:
    /// - Left Stick controls the skater's Left Foot; Right Stick controls the Right Foot.
    /// - Depending on BaseStance (Regular/Goofy) and RidingSwitch, one stick is the Back Foot and one is the Front Foot.
    /// - Pulling the back-foot stick down loads an Ollie; pushing the front-foot stick up loads a Nollie.
    /// - Loading BOTH sticks activates SkaterXL's High Pop crouch.
    /// - Releasing the pop stick (or flicking the opposite stick while loaded) fires the pop:
    ///     * Horizontal velocity of the flicking foot drives continuous Kickflip / Heelflip roll.
    ///     * Sweeping X motion of the popping foot drives continuous Shuvit / 360 Flip scoop yaw.
    /// - Mid-air stick clicks or stick catches damp board rotation and lock the board under the feet.
    /// </summary>
    public sealed class SkaterXLInputInterpreter
    {
        private const float LoadThreshold = 0.58f;
        private const float ReleaseThreshold = 0.25f;
        private const float ManualMinTilt = 0.20f;
        private const float ManualMaxTilt = 0.56f;
        private const float FlickSpeedThreshold = 3.2f; // stick units / sec

        private PopType _armedPop = PopType.None;
        private float _chargeTime;
        private float _peakScoopDeltaX;
        private float _prevFrontX;
        private float _prevFrontY;
        private float _prevBackX;
        private float _prevBackY;

        public SkateControlCommand Process(
            in GamepadSnapshot input,
            in BoardPhysicsState board,
            float dt)
        {
            if (dt <= 1e-5f) dt = 1f / 60f;

            // Determine which stick maps to Front vs Back foot right now
            bool leftIsFront = (board.BaseStance == Stance.Regular) ^ board.RidingSwitch;
            float frontX = leftIsFront ? input.LeftStickX : input.RightStickX;
            float frontY = leftIsFront ? input.LeftStickY : input.RightStickY;
            float backX = leftIsFront ? input.RightStickX : input.LeftStickX;
            float backY = leftIsFront ? input.RightStickY : input.LeftStickY;

            // Compute stick velocities (units/sec) for crisp SkaterXL flick & scoop detection
            float frontVx = (frontX - _prevFrontX) / dt;
            float frontVy = (frontY - _prevFrontY) / dt;
            float backVx = (backX - _prevBackX) / dt;
            float backVy = (backY - _prevBackY) / dt;

            // Flip direction sign depends on stance so flicking toward toes = Heelflip, toward heels = Kickflip
            float stanceSign = leftIsFront ? 1f : -1f;

            var cmd = new SkateControlCommand
            {
                CarveInput = Math.Clamp(input.RightTrigger - input.LeftTrigger, -1f, 1f),
                BodySpinInput = Math.Clamp(input.RightTrigger - input.LeftTrigger, -1f, 1f),
                PushRegular = input.PushRegularPressed,
                PushMongo = input.PushMongoPressed,
                BrakeHeld = input.BrakeHeld
            };

            bool canPop = board.State == SkateState.Rolling
                || board.State == SkateState.Crouching
                || board.State == SkateState.Manual
                || board.State == SkateState.NoseManual
                || board.State == SkateState.Grinding;

            if (canPop)
            {
                bool backPull = backY < -LoadThreshold;
                bool frontPush = frontY > LoadThreshold;

                // Arm pop if either foot reaches full crouch load
                if (_armedPop == PopType.None)
                {
                    if (backPull)
                    {
                        _armedPop = PopType.Ollie;
                        _chargeTime = 0f;
                        _peakScoopDeltaX = 0f;
                    }
                    else if (frontPush)
                    {
                        _armedPop = PopType.Nollie;
                        _chargeTime = 0f;
                        _peakScoopDeltaX = 0f;
                    }
                }

                if (_armedPop != PopType.None)
                {
                    _chargeTime = Math.Min(_chargeTime + dt, 0.75f);
                    cmd.CrouchDepth = Math.Clamp(_chargeTime / 0.35f, 0.25f, 1f);

                    // SkaterXL High Pop: both sticks pulled/pushed together
                    cmd.HighPopLoaded = (_armedPop == PopType.Ollie && frontY < -0.45f)
                        || (_armedPop == PopType.Nollie && backY > 0.45f);

                    // Track scoop sweep on the popping stick
                    float popX = _armedPop == PopType.Ollie ? backX : frontX;
                    float popVx = _armedPop == PopType.Ollie ? backVx : frontVx;
                    if (MathF.Abs(popX) > MathF.Abs(_peakScoopDeltaX))
                        _peakScoopDeltaX = popX;

                    // Check release or flick trigger
                    bool popReleased = (_armedPop == PopType.Ollie && backY > -ReleaseThreshold)
                        || (_armedPop == PopType.Nollie && frontY < ReleaseThreshold);

                    float flickStickVx = _armedPop == PopType.Ollie ? frontVx : backVx;
                    float flickStickVy = _armedPop == PopType.Ollie ? frontVy : backVy;
                    float flickSpeed = MathF.Sqrt(flickStickVx * flickStickVx + flickStickVy * flickStickVy);
                    bool flickTriggered = flickSpeed > FlickSpeedThreshold && _chargeTime > 0.04f;

                    if (popReleased || flickTriggered)
                    {
                        cmd.TriggeredPop = _armedPop;
                        float basePower = 0.62f + 0.38f * Math.Clamp(_chargeTime / 0.32f, 0f, 1f);
                        cmd.PopPower = cmd.HighPopLoaded ? Math.Min(1.22f, basePower * 1.20f) : basePower;

                        // Flick horizontal velocity -> continuous roll angular velocity (deg/s)
                        // ~680 deg/s produces a realistic single Kickflip / Heelflip in ~0.53s airtime
                        float lateralFlick = flickTriggered ? Math.Clamp(flickStickVx / 6.5f, -1.35f, 1.35f) : 0f;
                        cmd.FlipAngularVel = lateralFlick * 700f * stanceSign;

                        // Scoop on popping stick -> continuous yaw angular velocity (deg/s)
                        float scoopSignal = Math.Clamp(_peakScoopDeltaX * 1.15f + (popVx / 14f), -1.4f, 1.4f);
                        if (MathF.Abs(scoopSignal) > 0.22f)
                        {
                            float nollieInvert = _armedPop == PopType.Nollie ? -1f : 1f;
                            cmd.ScoopAngularVel = scoopSignal * 520f * stanceSign * nollieInvert;
                        }

                        // Authentic tail/nose pop pitch snap
                        cmd.PitchKickVel = _armedPop == PopType.Ollie ? 220f : -220f;

                        // Reset charge
                        _armedPop = PopType.None;
                        _chargeTime = 0f;
                        _peakScoopDeltaX = 0f;
                    }
                }
                else
                {
                    // Gentle half-tilt enters Manual / Nose Manual (or keyboard modifiers)
                    bool backManual = (backY < -ManualMinTilt && backY > -ManualMaxTilt && MathF.Abs(frontY) < 0.25f)
                        || input.ManualModifierHeld;
                    bool noseManual = (frontY > ManualMinTilt && frontY < ManualMaxTilt && MathF.Abs(backY) < 0.25f)
                        || input.NoseManualModifierHeld;

                    if (backManual)
                    {
                        cmd.WantsManual = true;
                        cmd.ManualTiltTarget = Math.Clamp(-backY / ManualMaxTilt, 0.35f, 1f);
                    }
                    else if (noseManual)
                    {
                        cmd.WantsNoseManual = true;
                        cmd.ManualTiltTarget = -Math.Clamp(frontY / ManualMaxTilt, 0.35f, 1f);
                    }
                }
            }
            else if (board.State == SkateState.Airborne)
            {
                _armedPop = PopType.None;
                _chargeTime = 0f;

                // Mid-air board catch: clicking L3/R3 or gently returning sticks into catch zone
                bool frontClick = leftIsFront ? input.LeftStickClick : input.RightStickClick;
                bool backClick = leftIsFront ? input.RightStickClick : input.LeftStickClick;

                cmd.CatchFrontFoot = frontClick || (board.AirTime > 0.22f && MathF.Abs(frontY) > 0.45f && MathF.Abs(frontVx) < 1.2f);
                cmd.CatchBackFoot = backClick || (board.AirTime > 0.22f && MathF.Abs(backY) > 0.45f && MathF.Abs(backVx) < 1.2f);
            }

            _prevFrontX = frontX;
            _prevFrontY = frontY;
            _prevBackX = backX;
            _prevBackY = backY;

            return cmd;
        }
    }
}
