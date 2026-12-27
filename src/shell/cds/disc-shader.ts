/**
 * Die Unterseite einer CD, so wie Licht sie wirklich zeichnet: Die Spur liegt
 * 1,6 µm eng und fächert weißes Licht in seine Farben auf. Welche Farbe man
 * sieht, hängt nur vom Winkel zwischen Licht, Scheibe und Auge ab.
 */
export const VERTEX = `#version 300 es
in vec2 place;
out vec2 at;
void main() {
  at = place;
  gl_Position = vec4(place, 0.0, 1.0);
}`;

export const FRAGMENT = `#version 300 es
precision highp float;
in vec2 at;
out vec4 color;

uniform float reach;      // Bildrand in mm
uniform float room;       // 0 dunkler Raum, 1 heller Raum
uniform vec2 tilt;        // Neigung im Bogenmaß
uniform vec2 lamp;        // Zeiger, -1 bis 1
uniform float turn;       // Drehwinkel
uniform float speed;      // 0 steht, 1 dreht schnell
uniform float ringCount;
uniform float hovered;
uniform float hoverPower;
uniform float laser;      // mm, 0: aus
uniform float heat;
uniform float burnt;      // bis hier ist gebrannt, in mm
uniform float reveal;     // so weit außen erscheinen Titel schon, in mm
uniform float plan;       // wie deutlich ungebrannte Titel zu sehen sind
uniform float awake;      // 0 bis 1: die Scheibe blendet auf
uniform sampler2D rings;  // Zeile 0: Farbe und Nummer, Zeile 1: von, bis

const float PITCH = 1600.0;
const float PI = 3.14159265;

float bell(float x, float middle, float width) {
  float d = (x - middle) / width;
  return exp(-d * d);
}

/** Die Farbe einer Wellenlänge in Nanometern. */
vec3 spectrum(float nm) {
  return vec3(
    bell(nm, 612.0, 48.0) + 0.24 * bell(nm, 428.0, 22.0),
    0.92 * bell(nm, 543.0, 42.0),
    1.05 * bell(nm, 456.0, 32.0)
  );
}

float grain(float x) {
  float i = floor(x);
  float a = fract(sin(i * 91.7) * 43758.5);
  float b = fract(sin((i + 1.0) * 91.7) * 43758.5);
  return mix(a, b, smoothstep(0.0, 1.0, fract(x)));
}

mat3 lean(vec2 t) {
  float cx = cos(t.x), sx = sin(t.x), cy = cos(t.y), sy = sin(t.y);
  return mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy)
    * mat3(1.0, 0.0, 0.0, 0.0, cx, sx, 0.0, -sx, cx);
}

/** Ein Licht auf der Spur: der weiße Glanz und seine Farbfächer. */
vec3 fan(vec3 source, vec3 tint, float width, vec3 p, vec3 eye, vec3 outward, vec3 along) {
  vec3 h = normalize(source - p) + eye;
  float across = dot(h, outward);
  float side = dot(h, along) / width;
  float beam = exp(-side * side);
  float path = abs(across) * PITCH;
  vec3 light = spectrum(path) + spectrum(path / 2.0) * 0.85 + spectrum(path / 3.0) * 0.6;
  // Reine Spektralfarben wirken giftig, echtes Licht mischt immer etwas Weiß dazu.
  light = mix(light, vec3(dot(light, vec3(0.4, 0.4, 0.3))), 0.16);
  float shine = exp(-across * across / 0.0022);
  return tint * beam * (light + vec3(shine) * 0.8);
}

void main() {
  vec2 q = at * reach;
  float r = length(q);
  float px = fwidth(r);
  if (r > 60.0 + px) { color = vec4(0.0); return; }
  vec2 e = r > 0.001 ? q / r : vec2(1.0, 0.0);
  mat3 toDisc = lean(-tilt);
  vec3 p = vec3(q, 0.0);
  vec3 eye = normalize(toDisc * vec3(0.0, 0.0, 250.0) - p);
  vec3 outward = vec3(e, 0.0);
  vec3 along = vec3(-e.y, e.x, 0.0);

  // Fenster links oben, Lampe rechts, dazu das Licht am Zeiger. Nah am Auge
  // ändert sich der Winkel schnell, dann laufen alle Farben über die Scheibe.
  vec3 windowLight = toDisc * vec3(-150.0, 175.0, 120.0);
  vec3 sideLight = toDisc * vec3(190.0, 95.0, 150.0);
  vec3 floorLight = toDisc * vec3(-40.0, -230.0, 170.0);
  vec3 handLight = toDisc * vec3(lamp * vec2(150.0, 150.0), 105.0);
  vec3 rainbow =
    fan(windowLight, vec3(0.95, 0.98, 1.0), 0.17, p, eye, outward, along) * 0.72
    + fan(sideLight, vec3(1.0, 0.94, 0.86), 0.13, p, eye, outward, along) * 0.5
    + fan(floorLight, vec3(0.92, 0.95, 1.0), 0.10, p, eye, outward, along) * 0.34
    + fan(handLight, vec3(1.0), 0.12, p, eye, outward, along) * 0.8;

  // Das Zimmer spiegelt sich weich im Metall.
  float sky = 0.5 + 0.5 * dot(e, normalize(vec2(-0.55, 0.83)));
  float sheen = pow(abs(dot(e, normalize(vec2(-0.62, 0.78)))), 5.0);
  vec3 dark = mix(vec3(0.075, 0.085, 0.10), vec3(0.20, 0.225, 0.245), sky) + sheen * 0.09;
  vec3 bright = mix(vec3(0.44, 0.48, 0.52), vec3(0.74, 0.77, 0.80), sky) + sheen * 0.14;
  vec3 metal = mix(dark, bright, room);
  // Der Farbstoff eines leeren Rohlings schimmert kühl grünblau.
  vec3 dye = metal * mix(vec3(0.80, 1.04, 1.10), vec3(0.90, 1.02, 1.04), room);
  float fine = grain(r * 7.0) * 0.6 + grain(r * 23.0) * 0.4;

  // ----- Daten
  float inData = smoothstep(25.0 - px, 25.0 + px, r) * (1.0 - smoothstep(58.0 - px, 58.0 + px, r));
  vec3 data = dye * (0.94 + 0.10 * fine);
  float place = clamp((r - 25.0) / 33.0, 0.0, 0.9999);
  vec4 ring = texture(rings, vec2(place, 0.25));
  vec4 span = texture(rings, vec2(place, 0.75));
  float isBurnt = 1.0 - smoothstep(burnt - px, burnt + px, r);
  float strength = 0.0;
  if (ring.a > 0.0) {
    float index = ring.a - 1.0;
    float isHovered = abs(index - hovered) < 0.5 ? hoverPower : 0.0;
    strength = mix(plan * (1.0 - smoothstep(reveal - 0.6, reveal + 0.6, r)), 1.0, isBurnt);
    float inside = min(r - span.x, span.y - r);
    float width = span.y - span.x;
    // Feine Kerbe zwischen zwei Titeln, innen Schatten, außen Licht.
    float gap = min(0.26, width * 0.22);
    float groove = 1.0 - smoothstep(0.0, gap, inside);
    vec3 ink = ring.rgb;
    // Über dem Metall, nicht über dem Farbstoff: Sonst wird Orange zu Braun.
    vec3 stained = metal * (0.94 + 0.10 * fine) * mix(vec3(1.0), ink * 2.0 + 0.10, 0.9)
      + ink * mix(mix(0.15, 0.30, isBurnt), 0.05, room);
    data = mix(data, stained, clamp(strength * 0.9 + isHovered * 0.35, 0.0, 1.0));
    data *= 1.0 - groove * 0.5 * max(strength, 0.35);
    data += ink * isHovered * (0.30 + 0.25 * smoothstep(width * 0.5, 0.0, abs(r - (span.x + span.y) * 0.5)));
    rainbow *= mix(1.0, 0.8, strength);
  }
  // Heiße Kante: Hier schreibt der Laser, der Schweif kühlt hinter ihm ab.
  float hot = 0.0;
  vec3 ember = vec3(0.0);
  if (laser > 0.0) {
    float off = r - laser;
    float angle = atan(q.y, q.x);
    float behind = mod(angle + PI * 0.25, 2.0 * PI) / (2.0 * PI);
    float trail = 0.30 + 0.70 * exp(-behind * 3.2);
    float line = exp(-off * off / 0.09) * trail;
    float afterglow = off < 0.0 ? exp(off / 2.6) * trail : exp(-off / 0.5) * trail * 0.7;
    vec2 spot = q - laser * vec2(cos(-PI * 0.25), sin(-PI * 0.25));
    float glow = exp(-dot(spot, spot) / 1.1) * 2.4 + exp(-length(spot) / 5.5) * 0.75;
    hot = heat;
    ember = vec3(1.0, 0.42, 0.16) * (afterglow * 0.42 + glow) + vec3(1.0, 0.86, 0.70) * (line * 0.95 + exp(-dot(spot, spot) / 0.35) * 2.0);
  }
  data += rainbow * mix(0.95, 0.72, room) * (0.90 + 0.16 * fine);

  // ----- Spiegelband innen, dort steht sonst die Nummer des Presswerks
  float inMirror = smoothstep(22.0 - px, 22.0 + px, r) * (1.0 - smoothstep(25.0 - px, 25.0 + px, r));
  float spokes = atan(q.y, q.x) + turn;
  float marks = step(0.62, fract(sin(floor(spokes * 46.0) * 12.9898) * 43758.5453));
  float code = marks * smoothstep(22.7, 22.8, r) * (1.0 - smoothstep(24.0, 24.1, r)) * step(0.3, sin(spokes * 0.5 + 0.4)) * (1.0 - speed);
  vec3 mirror = metal * 1.12 * (1.0 - code * 0.35) + rainbow * 0.22 + sheen * 0.10;

  // ----- Klare Mitte
  float inHub = smoothstep(7.5 - px, 7.5 + px, r) * (1.0 - smoothstep(22.0 - px, 22.0 + px, r));
  float stack = bell(r, 17.1, 0.42) + 0.45 * bell(r, 18.3, 0.25);
  float rim = bell(r, 7.9, 0.5) + 0.5 * bell(r, 21.6, 0.4);
  float glass = 0.10 + 0.16 * sheen + stack * (0.18 + 0.4 * sky) + rim * (0.25 + 0.4 * sky);
  vec3 clear = mix(vec3(0.72, 0.78, 0.83), vec3(0.93, 0.95, 0.97), sky * 0.6);
  // Im hellen Raum zeichnet sich klarer Kunststoff durch seine Schatten ab.
  clear = mix(clear, vec3(0.40, 0.46, 0.52) + sky * 0.35, room);

  // ----- Rand
  float inEdge = smoothstep(58.0 - px, 58.0 + px, r);
  float bevel = bell(r, 59.6, 0.45);
  vec3 edge = metal * 0.72 + vec3(bevel) * (0.25 + 0.5 * sky) + rainbow * 0.18;

  vec3 tone = data * inData + mirror * inMirror + edge * inEdge;
  float solid = inData + inMirror + inEdge * 0.86;
  vec4 result = vec4(tone, solid);
  result += vec4(clear * glass, glass * 0.8) * inHub;
  // Der Rest des Bildes bleibt weich, nie ausgebrannt.
  result.rgb = result.rgb / (1.0 + max(vec3(0.0), result.rgb - 0.82) * 0.75);
  result.rgb += ember * hot * (inData + 0.35 * (inMirror + inEdge));
  float outer = 1.0 - smoothstep(60.0 - px, 60.0 + px, r);
  float hole = smoothstep(7.5 - px, 7.5 + px, r);
  color = clamp(result, 0.0, 1.0) * outer * hole * awake;
}`;
