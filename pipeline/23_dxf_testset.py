"""A test set of DXF drawings for the DXF layer reader (static/js/dxf.js), see docs/dxf-dwg-layers.md.

    python pipeline/23_dxf_testset.py <out dir>

Needs ezdxf (pip install ezdxf, MIT), which is not a site dependency. Writes ordinary drawings in
ITM around Jerusalem (ASCII R2018, binary, R12 in cp1255 labelled ANSI_1252, millimetres, local
coordinates, the old Cassini grid, reversed Hebrew) and hostile ones (a block that inserts itself,
a million-cell array, an empty 90,000-cell array, a 10 x 10 levels fan-out).
"""

import os
import sys

import ezdxf
from ezdxf.enums import TextEntityAlignment

OUT = os.path.join(sys.argv[1] if len(sys.argv) > 1 else "dxf-testset", "")
os.makedirs(OUT, exist_ok=True)
X0, Y0 = 220400, 631600   # ITM, Jerusalem (Givat Ram area)

def build(ver="R2018", scale=1.0, x0=X0, y0=Y0, units=6):
    doc = ezdxf.new(ver, setup=True)
    doc.header["$INSUNITS"] = units
    S = lambda x, y: ((x0 + x) * scale, (y0 + y) * scale)
    L = doc.layers
    L.add("כבישים", color=1, linetype="CONTINUOUS", lineweight=50)
    L.add("גבולות", color=5, linetype="DASHED")
    L.add("CENTER_LINES", color=3, linetype="CENTER")
    L.add("עצים", color=94)
    L.add("טקסטים", color=7)
    L.add("מבנים", color=30)
    fr = L.add("FROZEN_LAYER", color=2); fr.freeze()
    off = L.add("OFF_LAYER", color=6); off.off()
    if ver != "R12":
        tc = L.add("TRUECOLOR", color=7); tc.rgb = (0x12, 0x9c, 0x7a)
    msp = doc.modelspace()
    # roads: thick red lines
    msp.add_line(S(0, 0), S(400, 0), dxfattribs={"layer": "כבישים"})
    msp.add_line(S(0, 0), S(0, 300), dxfattribs={"layer": "כבישים", "lineweight": 100})
    # a polyline with a bulge (half circle)
    if ver == "R12":
        msp.add_polyline2d([S(20, 20), S(120, 20), S(120, 80)], dxfattribs={"layer": "גבולות"})
        p = msp.add_polyline2d([S(150, 150), S(250, 150), S(250, 250), S(150, 250)], close=True, dxfattribs={"layer": "מבנים"})
    else:
        msp.add_lwpolyline([(*S(20, 20), 0, 0, 0), (*S(120, 20), 0, 0, 1), (*S(120, 80), 0, 0, 0), (*S(200, 80), 0, 0, 0)], format="xyseb", dxfattribs={"layer": "גבולות"})
        msp.add_lwpolyline([S(150, 150), S(250, 150), S(250, 250), S(150, 250)], close=True, dxfattribs={"layer": "מבנים"})
        msp.add_lwpolyline([S(300, 150), S(380, 150), S(380, 230)], close=True, dxfattribs={"layer": "מבנים", "color": 4, "linetype": "DOT"})
    msp.add_line(S(-50, 150), S(450, 150), dxfattribs={"layer": "CENTER_LINES"})
    msp.add_line(S(-50, 170), S(450, 170), dxfattribs={"layer": "CENTER_LINES", "linetype": "PHANTOM", "color": 140})
    msp.add_arc(S(300, 300)[0:2], 40 * scale, 0, 135, dxfattribs={"layer": "גבולות", "color": 1})
    # a mirrored arc (extrusion 0,0,-1): OCS x is -WCS x
    if ver != "R12":
        cx, cy = S(350, 300)
        msp.add_arc((-cx, cy), 30 * scale, 0, 90, dxfattribs={"layer": "גבולות", "color": 6, "extrusion": (0, 0, -1)})
    msp.add_circle(S(60, 220), 15 * scale, dxfattribs={"layer": "עצים"})
    if ver != "R12":
        msp.add_ellipse(S(60, 120), major_axis=(30 * scale, 10 * scale), ratio=0.4, dxfattribs={"layer": "גבולות", "color": 200})
        msp.add_spline([S(200, 300), S(230, 340), S(270, 280), S(320, 340), S(360, 300)], dxfattribs={"layer": "TRUECOLOR"})
    msp.add_point(S(10, 290) + (812.35 * scale,), dxfattribs={"layer": "עצים"})
    t = msp.add_text("שלום עולם", height=8 * scale, rotation=30, dxfattribs={"layer": "טקסטים", "color": 1})
    t.set_placement(S(200, 40), align=TextEntityAlignment.MIDDLE_CENTER)
    msp.add_text("Road 1 %%c50", height=5 * scale, dxfattribs={"layer": "טקסטים", "insert": S(10, 5)})
    if ver != "R12":
        msp.add_mtext("{\\fArial|b1;רחוב}\\Pהרצל \\C1;12\\S1^2;", dxfattribs={"layer": "טקסטים", "char_height": 6 * scale, "insert": S(300, 100), "attachment_point": 5})
    # a block: a tree symbol with a BYBLOCK circle and attributes
    blk = doc.blocks.new("TREE", base_point=(0, 0))
    blk.add_circle((0, 0), 3, dxfattribs={"color": 0, "layer": "0"})
    blk.add_line((-3, 0), (3, 0), dxfattribs={"color": 3, "layer": "0"})
    blk.add_attdef("מין", (4, 0), dxfattribs={"height": 2})
    for i, (x, y) in enumerate([(30, 260), (40, 250), (80, 270)]):
        ins = msp.add_blockref("TREE", S(x, y), dxfattribs={"layer": "עצים", "color": 3 + i * 2, "xscale": scale * (1 + i * .5), "yscale": scale * (1 + i * .5), "rotation": i * 20})
        ins.add_auto_attribs({"מין": ["אלון", "אורן", "חרוב"][i]})
    # nested block: a house = square + the tree, arrayed
    house = doc.blocks.new("HOUSE", base_point=(5, 5))
    house.add_lwpolyline([(0, 0), (10, 0), (10, 10), (0, 10)], close=True, dxfattribs={"layer": "0"}) if ver != "R12" else house.add_polyline2d([(0, 0), (10, 0), (10, 10), (0, 10)], close=True)
    house.add_blockref("TREE", (14, 5), dxfattribs={"layer": "0", "color": 0})
    msp.add_blockref("HOUSE", S(260, 20), dxfattribs={"layer": "מבנים", "color": 30, "rotation": 15, "xscale": 1.5 * scale, "yscale": 1.5 * scale})
    if ver != "R12":
        a = msp.add_blockref("HOUSE", S(300, 30), dxfattribs={"layer": "מבנים", "color": 210, "xscale": scale, "yscale": scale})
        a.dxf.column_count, a.dxf.row_count, a.dxf.column_spacing, a.dxf.row_spacing = 4, 2, 22 * scale, 22 * scale
        # hatch: solid, with a hole and an arc edge
        h = msp.add_hatch(color=5, dxfattribs={"layer": "מבנים"})
        h.paths.add_polyline_path([S(150, 50), S(230, 50), S(230, 110), S(150, 110)], is_closed=True)
        ep = h.paths.add_edge_path()
        ep.add_line(S(170, 70), S(190, 70)); ep.add_arc(S(190, 80), 10 * scale, 270, 90, ccw=True); ep.add_line(S(190, 90), S(170, 90)); ep.add_line(S(170, 90), S(170, 70))
        h2 = msp.add_hatch(color=1, dxfattribs={"layer": "גבולות"})
        ep = h2.paths.add_edge_path()
        ep.add_line(S(-40, -40), S(-10, -40)); ep.add_arc(S(-10, -25), 15 * scale, 90, 270, ccw=False); ep.add_line(S(-10, -10), S(-40, -10)); ep.add_line(S(-40, -10), S(-40, -40))
        msp.add_solid([S(420, 0), S(440, 0), S(420, 20), S(440, 20)], dxfattribs={"color": 2, "layer": "מבנים"})
        d = msp.add_linear_dim(base=S(0, -30), p1=S(0, 0), p2=S(400, 0), dxfattribs={"layer": "גבולות"}); d.render()
        msp.add_xline(S(0, 0), (1, 1))
        msp.add_line(S(0, 0), S(50, 50), dxfattribs={"layer": "FROZEN_LAYER"})
        msp.add_line(S(0, 50), S(50, 0), dxfattribs={"layer": "OFF_LAYER"})
        doc.layouts.get("Layout1").add_line((0, 0), (100, 100))
    return doc

build().saveas(OUT + "test-itm.dxf")
build().saveas(OUT + "test-itm-binary.dxf", fmt="bin")
build("R12").saveas(OUT + "test-r12.dxf", encoding="cp1255")
build(scale=1000.0, units=4).saveas(OUT + "test-mm.dxf")
build(x0=0, y0=0).saveas(OUT + "test-local.dxf")
build(x0=170000, y0=130000).saveas(OUT + "test-cassini.dxf")
# reversed Hebrew (old AutoCAD) in an R2000 file
d = ezdxf.new("R2000"); m = d.modelspace()
m.add_text("םולש 12", height=10, dxfattribs={"insert": (X0, Y0)})
m.add_line((X0, Y0), (X0 + 100, Y0))
d.saveas(OUT + "test-reversed.dxf")


# hostile drawings
d = ezdxf.new(); b = d.blocks.new("SELF"); b.add_line((0,0),(1,1)); b.add_blockref("SELF",(1,0)); b.add_blockref("SELF",(0,1))
d.modelspace().add_blockref("SELF",(220000,630000)); d.saveas(OUT + "hostile-selfref.dxf")
d = ezdxf.new(); b = d.blocks.new("B"); b.add_line((0,0),(1,1))
a = d.modelspace().add_blockref("B",(220000,630000)); a.dxf.column_count=1000; a.dxf.row_count=1000; a.dxf.column_spacing=1; a.dxf.row_spacing=1; d.saveas(OUT + "hostile-array.dxf")
d = ezdxf.new(); b = d.blocks.new("E")
a = d.modelspace().add_blockref("E",(220000,630000)); a.dxf.column_count=300; a.dxf.row_count=300; d.saveas(OUT + "hostile-emptyarray.dxf")
# nested fan-out: 10 levels of 10 inserts each
d = ezdxf.new(); prev=None
for i in range(10):
    b = d.blocks.new(f"L{i}")
    if prev is None: b.add_line((0,0),(1,0))
    else:
        for k in range(10): b.add_blockref(prev,(k,0))
    prev=f"L{i}"
d.modelspace().add_blockref(prev,(220000,630000)); d.saveas(OUT + "hostile-fanout.dxf")
print("written to", OUT)
