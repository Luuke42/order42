using UnityEngine;

namespace Luuke42.SkaterXLBoard.Runtime
{
    /// <summary>
    /// Builds a clean 8.25" popsicle skateboard runtime GameObject hierarchy (deck + grip + trucks + 4 wheels)
    /// so the skateboard renders immediately in-game even before loading a custom Unity AssetBundle.
    /// </summary>
    public static class ProceduralSkateboardVisual
    {
        public static GameObject CreateSkateboardRoot()
        {
            var root = new GameObject("SkaterXL_SkateboardRoot");

            // 1. Deck (8.25" x 31.8" = 0.21m x 0.808m)
            var deck = GameObject.CreatePrimitive(PrimitiveType.Cube);
            deck.name = "Deck_Maple";
            deck.transform.SetParent(root.transform, false);
            deck.transform.localPosition = new Vector3(0f, 0.0f, 0f);
            deck.transform.localScale = new Vector3(0.210f, 0.012f, 0.56f);
            StripCollider(deck);
            SetColor(deck, new Color(0.84f, 0.68f, 0.45f));

            // Nose & tail kick angles (~19 deg)
            CreateKick(root.transform, "Deck_Nose", new Vector3(0f, 0.018f, 0.34f), -19f);
            CreateKick(root.transform, "Deck_Tail", new Vector3(0f, 0.018f, -0.34f), 19f);

            // Grip tape strip
            var grip = GameObject.CreatePrimitive(PrimitiveType.Cube);
            grip.name = "Deck_GripTape";
            grip.transform.SetParent(root.transform, false);
            grip.transform.localPosition = new Vector3(0f, 0.007f, 0f);
            grip.transform.localScale = new Vector3(0.204f, 0.002f, 0.555f);
            StripCollider(grip);
            SetColor(grip, new Color(0.08f, 0.08f, 0.09f));

            // 2. Front & Rear Trucks + 54mm Urethane Wheels (wheelbase = 0.365m)
            CreateTruckAndWheels(root.transform, "Truck_Front", 0.182f);
            CreateTruckAndWheels(root.transform, "Truck_Rear", -0.182f);

            return root;
        }

        private static void CreateKick(Transform parent, string name, Vector3 localPos, float pitchDeg)
        {
            var kick = GameObject.CreatePrimitive(PrimitiveType.Cube);
            kick.name = name;
            kick.transform.SetParent(parent, false);
            kick.transform.localPosition = localPos;
            kick.transform.localRotation = Quaternion.Euler(pitchDeg, 0f, 0f);
            kick.transform.localScale = new Vector3(0.195f, 0.011f, 0.145f);
            StripCollider(kick);
            SetColor(kick, new Color(0.10f, 0.10f, 0.11f));
        }

        private static void CreateTruckAndWheels(Transform parent, string name, float zOffset)
        {
            var hanger = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            hanger.name = name + "_Hanger";
            hanger.transform.SetParent(parent, false);
            hanger.transform.localPosition = new Vector3(0f, -0.052f, zOffset);
            hanger.transform.localRotation = Quaternion.Euler(0f, 0f, 90f);
            hanger.transform.localScale = new Vector3(0.018f, 0.085f, 0.018f);
            StripCollider(hanger);
            SetColor(hanger, new Color(0.75f, 0.77f, 0.80f));

            foreach (float side in new[] { -0.088f, 0.088f })
            {
                var wheel = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
                wheel.name = name + (side < 0 ? "_WheelL" : "_WheelR");
                wheel.transform.SetParent(parent, false);
                wheel.transform.localPosition = new Vector3(side, -0.052f, zOffset);
                wheel.transform.localRotation = Quaternion.Euler(0f, 0f, 90f);
                wheel.transform.localScale = new Vector3(0.054f, 0.017f, 0.054f);
                StripCollider(wheel);
                SetColor(wheel, new Color(0.95f, 0.93f, 0.86f));
            }
        }

        private static void StripCollider(GameObject go)
        {
            var col = go.GetComponent<Collider>();
            if (col != null) Object.Destroy(col);
        }

        private static void SetColor(GameObject go, Color color)
        {
            var rend = go.GetComponent<Renderer>();
            if (rend != null && rend.material != null)
                rend.material.color = color;
        }
    }
}
