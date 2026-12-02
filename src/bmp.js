// @ts-check

import { decode, encode } from "../node_modules/@nktkas/bmp/esm/mod.js";

/**
 * @param {ArrayBuffer} arrayBuffer
 */
function decodeBMP(arrayBuffer) {
	const bytes = new Uint8Array(arrayBuffer);
	const { width, height, channels, data } = decode(bytes);
	const view = new DataView(arrayBuffer);
	const headerSize = view.getUint32(14, true);
	const bitsPerPixel = view.getUint16(headerSize === 12 ? 24 : 28, true);
	const colorTable = readColorTable(view, headerSize, bitsPerPixel);
	const rgba = new Uint8ClampedArray(width * height * 4);

	for (let sourceIndex = 0, targetIndex = 0; targetIndex < rgba.length; sourceIndex += channels, targetIndex += 4) {
		if (channels === 1) {
			rgba[targetIndex] = data[sourceIndex];
			rgba[targetIndex + 1] = data[sourceIndex];
			rgba[targetIndex + 2] = data[sourceIndex];
			rgba[targetIndex + 3] = 255;
		} else {
			rgba[targetIndex] = data[sourceIndex];
			rgba[targetIndex + 1] = data[sourceIndex + 1];
			rgba[targetIndex + 2] = data[sourceIndex + 2];
			rgba[targetIndex + 3] = channels === 4 ? data[sourceIndex + 3] : 255;
		}
	}

	return {
		bitsPerPixel,
		colorTable,
		imageData: new ImageData(rgba, width, height),
	};
}

/**
 * @param {DataView} view
 * @param {number} headerSize
 * @param {number} bitsPerPixel
 */
function readColorTable(view, headerSize, bitsPerPixel) {
	if (bitsPerPixel > 8) {
		return [];
	}

	const entrySize = headerSize === 12 ? 3 : 4;
	const paletteOffset = 14 + headerSize;
	const pixelDataOffset = view.getUint32(10, true);
	const availableEntries = Math.max(0, Math.floor((pixelDataOffset - paletteOffset) / entrySize));
	const maxColorCount = 1 << bitsPerPixel;
	const colorsUsed = headerSize === 12 || headerSize === 16 ? 0 : view.getUint32(46, true);
	const colorCount = Math.min(colorsUsed || maxColorCount, availableEntries, maxColorCount);
	const colorTable = [];

	for (let i = 0; i < colorCount; i += 1) {
		const offset = paletteOffset + i * entrySize;
		colorTable.push({
			r: view.getUint8(offset + 2),
			g: view.getUint8(offset + 1),
			b: view.getUint8(offset),
		});
	}

	return colorTable;
}

/**
 * @param {ImageData} imageData
 * @param {number} bitsPerPixel
 */
function encodeBMP(imageData, bitsPerPixel = 24) {
	if (bitsPerPixel !== 1 && bitsPerPixel !== 4 && bitsPerPixel !== 8 && bitsPerPixel !== 24) {
		throw new Error(`not supported: ${bitsPerPixel} bits per pixel`);
	}
	const data = new Uint8Array(imageData.data.buffer, imageData.data.byteOffset, imageData.data.byteLength);
	const encoded = encode({
		width: imageData.width,
		height: imageData.height,
		channels: 4,
		data,
	}, {
		bitsPerPixel,
		isTopDown: true,
	});
	const result = new ArrayBuffer(encoded.byteLength);
	new Uint8Array(result).set(encoded);
	return result;
}

export { decodeBMP, encodeBMP };
