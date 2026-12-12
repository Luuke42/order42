using System;
using System.Collections.Generic;

namespace Luuke42.SkaterXLBoard.Core
{
    /// <summary>
    /// Classifies SkaterXL-style trick names from accumulated board flip, scoop, body spin & grind state.
    /// </summary>
    public sealed class TrickDetector
    {
        public float AccumulatedRollDeg { get; private set; }
        public float AccumulatedBoardYawDeg { get; private set; }
        public float AccumulatedBodyYawDeg { get; private set; }
        public PopType LastPopType { get; private set; }
        public bool StartedSwitch { get; private set; }
        public string LastTrickDisplay { get; private set; } = "Ready";

        private readonly List<string> _comboChain = new List<string>();

        public void OnPop(PopType pop, bool ridingSwitch)
        {
            AccumulatedRollDeg = 0f;
            AccumulatedBoardYawDeg = 0f;
            AccumulatedBodyYawDeg = 0f;
            LastPopType = pop;
            StartedSwitch = ridingSwitch;
        }

        public void AccumulateAirRotation(float dRoll, float dBoardYaw, float dBodyYaw)
        {
            AccumulatedRollDeg += dRoll;
            AccumulatedBoardYawDeg += dBoardYaw;
            AccumulatedBodyYawDeg += dBodyYaw;
        }

        public void OnEnterGrind(GrindType grind)
        {
            string airTrick = ResolveAirTrickName();
            if (!string.IsNullOrEmpty(airTrick) && airTrick != "Ollie")
                _comboChain.Add(airTrick);

            string grindName = FormatGrind(grind);
            _comboChain.Add(grindName);
            LastTrickDisplay = string.Join(" -> ", _comboChain);
        }

        public void OnExitGrind(GrindType grind)
        {
            AccumulatedRollDeg = 0f;
            AccumulatedBoardYawDeg = 0f;
            AccumulatedBodyYawDeg = 0f;
        }

        public void OnLand()
        {
            string airTrick = ResolveAirTrickName();
            if (!string.IsNullOrEmpty(airTrick))
                _comboChain.Add(airTrick);

            if (_comboChain.Count > 0)
                LastTrickDisplay = string.Join(" -> ", _comboChain);

            _comboChain.Clear();
        }

        private string ResolveAirTrickName()
        {
            int flips = (int)MathF.Round(AccumulatedRollDeg / 360f);
            int shuvs = (int)MathF.Round(AccumulatedBoardYawDeg / 180f);
            int bodySpins = (int)MathF.Round(AccumulatedBodyYawDeg / 180f);

            string prefix = "";
            if (StartedSwitch && LastPopType == PopType.Nollie) prefix = "Fakie ";
            else if (StartedSwitch) prefix = "Switch ";
            else if (LastPopType == PopType.Nollie) prefix = "Nollie ";

            string spinPrefix = "";
            if (bodySpins != 0)
            {
                int deg = Math.Abs(bodySpins) * 180;
                spinPrefix = (bodySpins > 0 ? "BS " : "FS ") + deg + " ";
            }

            string core;
            if (flips == 0 && shuvs == 0)
            {
                core = LastPopType == PopType.Nollie ? "Nollie" : "Ollie";
                if (core == "Nollie" && prefix == "Nollie ") prefix = "";
            }
            else if (flips == 1 && shuvs == 2) core = "360 Flip";
            else if (flips == -1 && shuvs == -2) core = "Laser Flip";
            else if (flips == 1 && shuvs == 1) core = "Varial Kickflip";
            else if (flips == -1 && shuvs == -1) core = "Varial Heelflip";
            else if (flips == 1 && shuvs == -1) core = "Hardflip";
            else if (flips == -1 && shuvs == 1) core = "Inward Heelflip";
            else if (flips > 0 && shuvs == 0) core = flips == 1 ? "Kickflip" : $"{flips}x Kickflip";
            else if (flips < 0 && shuvs == 0) core = flips == -1 ? "Heelflip" : $"{-flips}x Heelflip";
            else if (flips == 0 && Math.Abs(shuvs) == 1) core = shuvs > 0 ? "Pop Shuvit" : "FS Pop Shuvit";
            else if (flips == 0 && Math.Abs(shuvs) >= 2) core = $"{Math.Abs(shuvs) * 180} Shuvit";
            else core = $"{Math.Abs(flips)}x Flip {Math.Abs(shuvs) * 180} Shuv";

            return (prefix + spinPrefix + core).Trim();
        }

        private static string FormatGrind(GrindType g) => g switch
        {
            GrindType.FiftyFifty => "50-50 Grind",
            GrindType.FiveOh => "5-0 Grind",
            GrindType.Nosegrind => "Nosegrind",
            GrindType.Boardslide => "Boardslide",
            GrindType.Lipslide => "Lipslide",
            GrindType.Crooked => "Crooked Grind",
            GrindType.Feeble => "Feeble Grind",
            GrindType.Smith => "Smith Grind",
            _ => "Grind"
        };
    }
}
