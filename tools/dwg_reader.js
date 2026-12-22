// DWG 읽기 (LibreDWG, GPL-3.0). cad_viewer.py --dwg 로 만들 때만 들어감.
// LibreDWG 결과를 DXF 해석 결과와 같은 모양으로 바꿔 DXF 화면 코드를 그대로 씀.
import { createModule, LibreDwg, Dwg_File_Type } from "@mlightcad/libredwg-web";
import aciTable from "dxf-parser/dist/AutoCadColorIndex";

const ACI = aciTable.default || aciTable;
const DEG = 180 / Math.PI;
let lib = null;

const trueColor = c => (c === undefined || c === 0xffffff) ? undefined : c;
const aci = i => i >= 1 && i <= 255 ? (i === 7 ? 0xffffff : ACI[i]) : undefined;

function hatch(e, base) {
	const out = [];
	for (const path of e.boundaryPaths || []) {
		if (path.vertices) out.push({ ...base, type: "LWPOLYLINE", vertices: path.vertices, shape: true });
		for (const g of path.edges || []) {
			if (g.type === 1) out.push({ ...base, type: "LINE", vertices: [g.start, g.end] });
			else if (g.type === 2) {
				const ccw = g.isCCW !== false && g.isCCW !== 0;
				out.push({ ...base, type: "ARC", center: g.center, radius: g.radius,
					startAngle: ccw ? g.startAngle : -g.endAngle, endAngle: ccw ? g.endAngle : -g.startAngle });
			} else if (g.type === 3) {
				const ccw = g.isCCW !== false && g.isCCW !== 0;
				out.push({ ...base, type: "ELLIPSE", center: g.center, majorAxisEndPoint: g.end, axisRatio: g.lengthOfMinorAxis,
					startAngle: ccw ? g.startAngle : -g.endAngle, endAngle: ccw ? g.endAngle : -g.startAngle });
			} else if (g.type === 4) out.push({ ...base, type: "SPLINE", controlPoints: g.controlPoints,
				knotValues: g.knots, degreeOfSplineCurve: g.degree, fitPoints: g.fitDatum });
		}
	}
	return out;
}

function convert(e, inBlock) {
	const base = {
		layer: e.layer, colorIndex: e.colorIndex, color: trueColor(e.color) ?? aci(e.colorIndex),
		visible: e.isVisible !== false, extrusionDirection: e.extrusionDirection
	};
	const text = (t, type) => ({ ...base, type, text: t.text, textHeight: t.textHeight, startPoint: t.startPoint,
		endPoint: t.endPoint, rotation: (t.rotation || 0) * DEG, halign: t.halign, valign: t.valign,
		extrusionDirection: t.extrusionDirection });
	switch (e.type) {
		case "LINE": return [{ ...base, type: "LINE", vertices: [e.startPoint, e.endPoint], extrusionDirection: undefined }];
		case "CIRCLE": return [{ ...base, type: "CIRCLE", center: e.center, radius: e.radius }];
		case "ARC": return [{ ...base, type: "ARC", center: e.center, radius: e.radius, startAngle: e.startAngle, endAngle: e.endAngle }];
		case "ELLIPSE": return [{ ...base, type: "ELLIPSE", center: e.center, majorAxisEndPoint: e.majorAxisEndPoint,
			axisRatio: e.axisRatio, startAngle: e.startAngle, endAngle: e.endAngle, extrusionDirection: undefined }];
		case "LWPOLYLINE": return [{ ...base, type: "LWPOLYLINE", vertices: e.vertices, shape: !!(e.flag & 512) }];
		case "POLYLINE2D": case "POLYLINE3D": return [{ ...base, type: "POLYLINE", vertices: e.vertices, shape: !!(e.flag & 1) }];
		case "SPLINE": return [{ ...base, type: "SPLINE", controlPoints: e.controlPoints, knotValues: e.knots,
			degreeOfSplineCurve: e.degree, fitPoints: e.fitPoints, extrusionDirection: undefined }];
		case "LEADER": return [{ ...base, type: "POLYLINE", vertices: e.vertices }];
		case "SOLID": case "TRACE": return [{ ...base, type: "SOLID", points: [e.corner1, e.corner2, e.corner3, e.corner4] }];
		case "3DFACE": return [{ ...base, type: "3DFACE", vertices: [e.corner1, e.corner2, e.corner3, e.corner4] }];
		case "HATCH": return hatch(e, base);
		case "TEXT": return [text(e, "TEXT")];
		case "ATTRIB": return e.flags & 1 ? [] : [text(e.text, "TEXT")];
		case "ATTDEF": return inBlock || e.flags & 1 ? [] : [text(e.text, "TEXT")];
		case "MTEXT": return [{ ...base, type: "MTEXT", position: e.insertionPoint, height: e.textHeight, text: e.text,
			attachmentPoint: e.attachmentPoint, directionVector: e.direction, rotation: (e.rotation || 0) * DEG }];
		case "INSERT": return [{ ...base, type: "INSERT", name: e.name, position: e.insertionPoint, xScale: e.xScale,
			yScale: e.yScale, rotation: (e.rotation || 0) * DEG, rowCount: e.rowCount, columnCount: e.columnCount,
			rowSpacing: e.rowSpacing, columnSpacing: e.columnSpacing }];
		case "DIMENSION": return [{ ...base, type: "DIMENSION", block: e.name, extrusionDirection: undefined }];
		default: return [];
	}
}

export async function readDwg(bytes) {
	lib ||= LibreDwg.createByWasmInstance(await createModule({
		wasmBinary: Uint8Array.from(atob(document.getElementById("dwgwasm").textContent), c => c.charCodeAt(0))
	}));
	let data;
	try {
		data = lib.dwg_read_data(bytes, Dwg_File_Type.DWG);
		if (!data) throw new Error("read failed");
		const db = lib.convert(data);

		const layers = {};
		for (const l of db.tables.LAYER.entries)
			layers[l.name] = { color: trueColor(l.color) ?? aci(l.colorIndex) ?? 0xffffff, visible: !l.off, frozen: l.frozen };

		const blocks = {};
		let modelSpace = null;
		for (const b of db.tables.BLOCK_RECORD.entries) {
			const isModel = /^\*model_space$/i.test(b.name);
			const entities = b.entities.flatMap(e => convert(e, !isModel));
			// 블록에 붙은 속성 글자
			for (const e of b.entities) if (e.type === "INSERT") entities.push(...(e.attribs || []).flatMap(a => convert({ ...a, type: "ATTRIB" })));
			blocks[b.name] = { position: b.basePoint, entities };
			if (isModel) modelSpace = entities;
		}
		return { tables: { layer: { layers } }, blocks, entities: modelSpace || [] };
	} catch (e) {
		lib = null;   // 읽다가 실패하면 모듈 상태가 깨질 수 있어 새로 만듦
		throw e;
	} finally {
		if (data && lib) lib.dwg_free(data);
	}
}
