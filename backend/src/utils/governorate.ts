import { readFileSync } from "node:fs";
import { haversineDistanceKm, isPointInsidePolygon, type GeoPoint } from "./geo.js";

/// Which Egyptian governorate a point is in, worked out locally from the
/// boundary file in src/data - no third party ever sees anyone's location.

const ARABIC_NAMES: Record<string, string> = {
  "North Sinai Governorate": "شمال سيناء",
  "South Sinai Governorate": "جنوب سيناء",
  "Aswan Governorate": "أسوان",
  "Red Sea Governorate": "البحر الأحمر",
  "Matrouh Governorate": "مطروح",
  "New Valley Governorate": "الوادي الجديد",
  "Alexandria Governorate": "الإسكندرية",
  "Ismailia Governorate": "الإسماعيلية",
  "Suez Governorate": "السويس",
  "Gharbiyya Governorate": "الغربية",
  "Faiyum Governorate": "الفيوم",
  "Beni Suef Governorate": "بني سويف",
  "Minya Governate": "المنيا",
  "Asyut Governorate": "أسيوط",
  "Sohag Governorate": "سوهاج",
  "Qena Governorate": "قنا",
  "Luxor Governate": "الأقصر",
  "Giza Governorate": "الجيزة",
  "Monufia Governorate": "المنوفية",
  "Beheira Governorate": "البحيرة",
  "Cairo Governorate": "القاهرة",
  "Qalyubia Governorate": "القليوبية",
  "Dakahlia Governorate": "الدقهلية",
  "Damietta Governorate": "دمياط",
  "Kafr el-Sheikh Governorate": "كفر الشيخ",
  "Port Said Governorate": "بورسعيد",
  "Al Sharqia Governorate": "الشرقية",
};

export const OUTSIDE_EGYPT = "خارج مصر";

/// The outlines are simplified, so a point on a coast or a river bank can
/// fall just outside all of them; within this distance it still counts.
const EDGE_TOLERANCE_KM = 5;

type Ring = GeoPoint[];
interface Governorate {
  name: string;
  /// Each polygon is an outer ring followed by its holes.
  polygons: Ring[][];
}

interface Feature {
  properties: { shapeName: string };
  geometry:
    | { type: "Polygon"; coordinates: number[][][] }
    | { type: "MultiPolygon"; coordinates: number[][][][] };
}

let cache: Governorate[] | null = null;

const load = (): Governorate[] => {
  if (cache) return cache;
  const file = new URL("../data/egypt-governorates.geojson", import.meta.url);
  const geojson = JSON.parse(readFileSync(file, "utf8")) as { features: Feature[] };

  cache = geojson.features.map((f) => {
    const polygons =
      f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
    return {
      name: ARABIC_NAMES[f.properties.shapeName] ?? f.properties.shapeName,
      polygons: polygons.map((rings) =>
        rings.map((ring) => ring.map(([lng, lat]) => ({ lat: lat!, lng: lng! }))),
      ),
    };
  });
  return cache;
};

export const findGovernorate = (lat: number, lng: number): string => {
  const point = { lat, lng };
  const governorates = load();

  for (const gov of governorates) {
    const inside = gov.polygons.some(
      ([outer, ...holes]) =>
        isPointInsidePolygon(point, outer!) &&
        !holes.some((hole) => isPointInsidePolygon(point, hole)),
    );
    if (inside) return gov.name;
  }

  let nearest = OUTSIDE_EGYPT;
  let best = EDGE_TOLERANCE_KM;
  for (const gov of governorates) {
    for (const polygon of gov.polygons) {
      for (const vertex of polygon[0]!) {
        const distance = haversineDistanceKm(point, vertex);
        if (distance <= best) {
          best = distance;
          nearest = gov.name;
        }
      }
    }
  }
  return nearest;
};
