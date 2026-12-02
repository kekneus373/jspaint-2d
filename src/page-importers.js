// @ts-check
/* global UTIF */

/**
 * @typedef {object} PageImporter
 * @property {string} file_format
 * @property {number} page_count
 * @property {(page_number: number) => Promise<ImageData>|ImageData} render_page
 * @property {() => Promise<void>|void} dispose
 */

/**
 * @param {ArrayBuffer} array_buffer
 * @param {"pdf"|"tiff_be"|"tiff_le"|"djvu"|"gif"} type
 * @returns {Promise<PageImporter>}
 */
async function create_page_importer(array_buffer, type) {
	if (type === "gif") {
		const { Reader } = await import("../node_modules/ts-gif/dist/index.js");
		// The package's declaration requires Node Buffer, but its reader operates on Uint8Array in browsers.
		// @ts-expect-error
		const reader = new Reader(new Uint8Array(array_buffer));
		const width = reader.getWidth();
		const height = reader.getHeight();
		const frame_count = reader.numFrames();
		const gif_bytes = new Uint8Array(array_buffer);
		const packed_fields = gif_bytes[10];
		const background_index = gif_bytes[11];
		const global_palette_size = 1 << ((packed_fields & 7) + 1);
		const has_global_palette = (packed_fields & 0x80) !== 0;
		const background_color = new Uint8ClampedArray(4);
		if (has_global_palette && background_index < global_palette_size) {
			background_color.set(gif_bytes.subarray(13 + background_index * 3, 16 + background_index * 3));
			background_color[3] = 255;
		}
		if (!frame_count) {
			throw new Error("The GIF file contains no frames.");
		}

		const frames = [];
		const pixels = new Uint8ClampedArray(width * height * 4);
		let previous_frame = null;
		let previous_disposal_pixels = null;
		for (let frame_number = 0; frame_number < frame_count; frame_number++) {
			if (previous_frame?.disposal === 2) {
				const { x, y, width: frame_width, height: frame_height } = previous_frame;
				const clear_color = previous_frame.transparent_index === background_index ? new Uint8ClampedArray(4) : background_color;
				for (let row = y; row < y + frame_height; row++) {
					for (let column = x; column < x + frame_width; column++) {
						pixels.set(clear_color, (row * width + column) * 4);
					}
				}
			} else if (previous_frame?.disposal === 3 && previous_disposal_pixels) {
				pixels.set(previous_disposal_pixels);
			}

			const frame = reader.frameInfo(frame_number);
			previous_disposal_pixels = frame.disposal === 3 ? new Uint8ClampedArray(pixels) : null;
			const frame_pixels = new Uint8Array(pixels.length);
			reader.decodeAndBlitFrameRGBA(frame_number, frame_pixels);
			for (let i = 0; i < pixels.length; i += 4) {
				if (frame_pixels[i + 3] !== 0) {
					pixels[i] = frame_pixels[i];
					pixels[i + 1] = frame_pixels[i + 1];
					pixels[i + 2] = frame_pixels[i + 2];
					pixels[i + 3] = 255;
				}
			}
			frames.push(new ImageData(new Uint8ClampedArray(pixels), width, height));
			previous_frame = frame;
		}

		return {
			file_format: "image/gif",
			page_count: frame_count,
			render_page(page_number) {
				const frame = frames[page_number - 1];
				if (!frame) {
					throw new RangeError(`GIF frame ${page_number} does not exist.`);
				}
				return frame;
			},
			dispose() {},
		};
	}

	if (type === "pdf") {
		const pdfjs = await import("../node_modules/pdfjs-dist/build/pdf.mjs");
		pdfjs.GlobalWorkerOptions.workerSrc = new URL("../node_modules/pdfjs-dist/build/pdf.worker.mjs", import.meta.url).href;

		const pdf = await pdfjs.getDocument({
			data: new Uint8Array(array_buffer),
			cMapUrl: new URL("../node_modules/pdfjs-dist/cmaps/", import.meta.url).href,
			cMapPacked: true,
			standardFontDataUrl: new URL("../node_modules/pdfjs-dist/standard_fonts/", import.meta.url).href,
		}).promise;

		return {
			file_format: "application/pdf",
			page_count: pdf.numPages,
			async render_page(page_number) {
				const page = await pdf.getPage(page_number);
				const viewport = page.getViewport({ scale: 1.5 });
				const canvas = document.createElement("canvas");
				canvas.width = Math.ceil(viewport.width);
				canvas.height = Math.ceil(viewport.height);
				const context = canvas.getContext("2d");
				if (!context) {
					throw new Error("Could not create a canvas context to render the PDF page.");
				}
				await page.render({ canvasContext: context, viewport }).promise;
				return context.getImageData(0, 0, canvas.width, canvas.height);
			},
			async dispose() {
				await pdf.destroy();
			},
		};
	}

	if (type === "tiff_be" || type === "tiff_le") {
		const ifds = UTIF.decode(array_buffer);
		if (!ifds.length) {
			throw new Error("The TIFF file contains no pages.");
		}
		let pages = ifds;
		if (ifds.length === 1 && ifds[0].subIFD?.length) {
			const candidates = [ifds[0], ...ifds[0].subIFD];
			const largest = candidates.reduce((previous, current) =>
				current.width * current.height > previous.width * previous.height ? current : previous
			);
			pages = [largest];
		}

		return {
			file_format: "image/tiff",
			page_count: pages.length,
			render_page(page_number) {
				const page = pages[page_number - 1];
				if (!page) {
					throw new RangeError(`TIFF page ${page_number} does not exist.`);
				}
				UTIF.decodeImage(array_buffer, page, ifds);
				const rgba = UTIF.toRGBA8(page);
				const pixels = new Uint8ClampedArray(rgba.length);
				pixels.set(rgba);
				return new ImageData(pixels, page.width, page.height);
			},
			dispose() {},
		};
	}

	if (type === "djvu") {
		const djvu = await import("../node_modules/djvu-rs/djvu_rs.js");
		await djvu.default();
		const document = djvu.WasmDocument.from_bytes(new Uint8Array(array_buffer));
		const page_count = document.page_count();
		if (!page_count) {
			document.free();
			throw new Error("The DjVu file contains no pages.");
		}

		return {
			file_format: "image/vnd.djvu",
			page_count,
			render_page(page_number) {
				if (!Number.isInteger(page_number) || page_number < 1 || page_number > page_count) {
					throw new RangeError(`DjVu page ${page_number} does not exist.`);
				}
				const page = document.page(page_number - 1);
				const dpi = Math.min(page.dpi() || 150, 150);
				const pixels = page.render(dpi);
				const image_data_pixels = new Uint8ClampedArray(pixels.length);
				image_data_pixels.set(pixels);
				return new ImageData(image_data_pixels, page.width_at(dpi), page.height_at(dpi));
			},
			dispose() {
				document.free();
			},
		};
	}

	throw new Error(`Unsupported paged image type: ${type}`);
}

export { create_page_importer };
