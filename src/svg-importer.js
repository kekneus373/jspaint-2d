// @ts-check
/* global UPNG */

const MAX_SVG_DIMENSION = 16384;
const MAX_SVG_PIXELS = 16_777_216;

/** @type {Promise<typeof import("../node_modules/svg2png-wasm/dist/index.mjs")>|undefined} */
let svg2png_module_promise;

function get_svg2png_module() {
	if (!svg2png_module_promise) {
		svg2png_module_promise = import("../node_modules/svg2png-wasm/dist/index.mjs").then(async (svg2png_module) => {
			await svg2png_module.initialize(new URL("../node_modules/svg2png-wasm/svg2png_wasm_bg.wasm", import.meta.url));
			return svg2png_module;
		}).catch((error) => {
			svg2png_module_promise = undefined;
			throw error;
		});
	}
	return svg2png_module_promise;
}

/**
 * @param {string} svg_text
 */
function parse_svg_document(svg_text) {
	const svg_document = new DOMParser().parseFromString(svg_text, "image/svg+xml");
	const svg_element = svg_document.documentElement;
	if (svg_element.localName !== "svg") {
		throw new Error("The file does not contain a valid SVG document.");
	}
	return svg_element;
}

/**
 * @param {string} svg_text
 */
function is_svg_text(svg_text) {
	const svg_document = new DOMParser().parseFromString(svg_text, "image/svg+xml");
	return svg_document.documentElement.localName === "svg";
}

/**
 * @param {string|null} length
 */
function parse_svg_length(length) {
	const match = length?.trim().match(/^([+]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(px|in|cm|mm|pt|pc|q)?$/i);
	if (!match) {
		return undefined;
	}
	const unit_to_pixels = {
		px: 1,
		in: 96,
		cm: 96 / 2.54,
		mm: 96 / 25.4,
		pt: 96 / 72,
		pc: 16,
		q: 96 / 101.6,
	};
	const value = Number(match[1]) * unit_to_pixels[(match[2] || "px").toLowerCase()];
	return Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * @param {string} svg_text
 * @returns {{width: number, height: number}}
 */
function get_svg_dimensions(svg_text) {
	const svg_element = parse_svg_document(svg_text);
	const view_box_values = svg_element.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
	const view_box_width = view_box_values?.length === 4 && Number.isFinite(view_box_values[2]) && view_box_values[2] > 0 ? view_box_values[2] : undefined;
	const view_box_height = view_box_values?.length === 4 && Number.isFinite(view_box_values[3]) && view_box_values[3] > 0 ? view_box_values[3] : undefined;
	const aspect_ratio = view_box_width && view_box_height ? view_box_width / view_box_height : 2;
	const explicit_width = parse_svg_length(svg_element.getAttribute("width"));
	const explicit_height = parse_svg_length(svg_element.getAttribute("height"));
	let width = explicit_width ?? (explicit_height ? explicit_height * aspect_ratio : view_box_width ?? 300);
	let height = explicit_height ?? (explicit_width ? explicit_width / aspect_ratio : view_box_height ?? 150);
	const scale = Math.min(
		1,
		MAX_SVG_DIMENSION / width,
		MAX_SVG_DIMENSION / height,
		Math.sqrt(MAX_SVG_PIXELS) / Math.sqrt(width) / Math.sqrt(height),
	);
	width = Math.max(1, Math.floor(width * scale));
	height = Math.max(1, Math.floor(height * scale));
	return { width, height };
}

/**
 * @param {number} width
 * @param {number} height
 */
function validate_svg_dimensions(width, height) {
	if (
		!Number.isSafeInteger(width) ||
		!Number.isSafeInteger(height) ||
		width < 1 ||
		height < 1 ||
		width > MAX_SVG_DIMENSION ||
		height > MAX_SVG_DIMENSION ||
		width * height > MAX_SVG_PIXELS
	) {
		throw new RangeError(`SVG dimensions must be positive integers, no larger than ${MAX_SVG_DIMENSION} pixels per side or ${MAX_SVG_PIXELS} pixels total.`);
	}
}

/**
 * @param {string} svg_text
 * @param {number} width
 * @param {number} height
 * @returns {Promise<ImageData>}
 */
async function svg_to_image_data(svg_text, width, height) {
	validate_svg_dimensions(width, height);
	const { svg2png } = await get_svg2png_module();
	const png_bytes = await svg2png(svg_text, { width, height });
	const png_array_buffer = png_bytes.buffer.slice(png_bytes.byteOffset, png_bytes.byteOffset + png_bytes.byteLength);
	const decoded = UPNG.decode(png_array_buffer);
	const rgba = UPNG.toRGBA8(decoded)[0];
	return new ImageData(new Uint8ClampedArray(rgba), decoded.width, decoded.height);
}

export { get_svg_dimensions, is_svg_text, MAX_SVG_DIMENSION, MAX_SVG_PIXELS, svg_to_image_data, validate_svg_dimensions };
