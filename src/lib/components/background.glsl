precision highp float;

uniform vec2 u_resolution;
uniform float u_phase;
// 0 on the empty screen, 1 behind text that people read.
uniform float u_reading;

const float INNER_RADIUS = 0.6;
const float NOISE_SCALE = 0.65;

// Light that is left behind the text column, and on the whole canvas in reading mode.
// The text contrast in docs/design.md depends on these three.
const float COLUMN_LIGHT = 0.6;
const float COLUMN_LIGHT_READING = 0.3;
const float READING_LIGHT = 0.42;

vec3 hash33(vec3 p) {
	p = fract(p * vec3(0.1031, 0.11369, 0.13787));
	p += dot(p, p.yxz + 19.19);
	return -1.0 + 2.0 * fract(vec3(p.x + p.y, p.x + p.z, p.y + p.z) * p.zyx);
}

float snoise3(vec3 p) {
	const float K1 = 0.333333333;
	const float K2 = 0.166666667;

	vec3 i = floor(p + (p.x + p.y + p.z) * K1);
	vec3 d0 = p - (i - (i.x + i.y + i.z) * K2);

	vec3 e = step(vec3(0.0), d0 - d0.yzx);
	vec3 i1 = e * (1.0 - e.zxy);
	vec3 i2 = 1.0 - e.zxy * (1.0 - e);

	vec3 d1 = d0 - (i1 - K2);
	vec3 d2 = d0 - (i2 - K1);
	vec3 d3 = d0 - 0.5;

	vec4 h = max(0.6 - vec4(dot(d0, d0), dot(d1, d1), dot(d2, d2), dot(d3, d3)), 0.0);
	vec4 n = h * h * h * h * vec4(
		dot(d0, hash33(i)),
		dot(d1, hash33(i + i1)),
		dot(d2, hash33(i + i2)),
		dot(d3, hash33(i + 1.0))
	);

	return dot(vec4(31.316), n);
}

// A ring around the bottom left corner, with a highlight that travels along it.
float ring(vec2 uv) {
	float len = length(uv);
	float noise = snoise3(vec3(uv * NOISE_SCALE, u_phase * 0.5)) * 0.5 + 0.5;
	float radius = mix(mix(INNER_RADIUS, 1.0, 0.4), mix(INNER_RADIUS, 1.0, 0.6), noise);
	float fromRing = abs(len - radius);

	float glow = 1.0 / (1.0 + fromRing * 10.0);
	glow *= 1.0 - smoothstep(radius, radius * 1.05, len);

	vec2 highlightAt = vec2(cos(u_phase), -sin(u_phase)) * radius;
	float fromHighlight = distance(uv, highlightAt);
	float highlight = 1.5 / (1.0 + fromHighlight * fromHighlight * 5.0);
	highlight *= 1.0 / (1.0 + fromRing * 50.0);

	float sweep = cos(atan(uv.y, uv.x) + u_phase * 2.0) * 0.5 + 0.5;
	float light = mix(0.1, mix(0.67, 0.3, sweep), glow) + highlight;

	light *= 1.0 - smoothstep(mix(INNER_RADIUS, 1.0, noise * 0.5), 1.0, len);
	light *= smoothstep(INNER_RADIUS, mix(INNER_RADIUS, 1.0, 0.5), len);
	return clamp(light, 0.0, 1.0);
}

void main() {
	float light = ring(gl_FragCoord.xy / u_resolution);

	// The canvas has one pixel per CSS pixel, so these match the 720px text column.
	float side = smoothstep(340.0, 720.0, abs(gl_FragCoord.x - u_resolution.x * 0.5));
	float open = mix(COLUMN_LIGHT, 1.0, side);
	float dimmed = mix(COLUMN_LIGHT_READING, 1.0, side) * READING_LIGHT;
	light *= mix(open, dimmed, u_reading);

	// Dither, because the dimmed gradient has fewer steps than the screen shows.
	float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
	light = clamp(light + (noise - 0.5) * 2.0 / 255.0, 0.0, 1.0);

	// White with alpha adds light to --bg. The light theme inverts it, so it adds shade.
	gl_FragColor = vec4(light);
}
