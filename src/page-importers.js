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
 * @param {"pdf"|"tiff_be"|"tiff_le"|"djvu"} type
 * @returns {Promise<PageImporter>}
 */
async function create_page_importer(array_buffer, type) {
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
