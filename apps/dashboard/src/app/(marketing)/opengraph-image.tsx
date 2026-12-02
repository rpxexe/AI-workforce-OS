import { ImageResponse } from "next/og";

// The share image for the landing and status pages. ImageResponse cannot read CSS variables, so the dark theme's
// values are written out here: background #09090B (--background), text #FAFAFA (--foreground), #A1A1A1 (--muted-foreground).
export const alt = "Avoxbot: AI employees that answer every channel";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const BARS = [35, 70, 50, 95, 60, 80, 40, 65, 30];

export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 80, background: "#09090B", color: "#FAFAFA" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 20, fontSize: 40, fontWeight: 600 }}>
          Avoxbot
          <div style={{ display: "flex", alignItems: "center", gap: 5, height: 36 }}>
            {BARS.map((h, i) => (
              <div key={i} style={{ width: 5, height: `${h}%`, borderRadius: 3, background: "#FAFAFA" }} />
            ))}
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div style={{ fontSize: 84, fontWeight: 700, letterSpacing: -3, lineHeight: 1.05 }}>AI employees that answer every channel</div>
          <div style={{ fontSize: 34, color: "#A1A1A1" }}>Voice, WhatsApp, web chat and email. One employee, one memory.</div>
        </div>
      </div>
    ),
    size,
  );
}
