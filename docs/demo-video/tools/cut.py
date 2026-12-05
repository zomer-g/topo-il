import os, subprocess, json, shutil, sys
import imageio_ffmpeg
FF = imageio_ffmpeg.get_ffmpeg_exe()
D = os.path.dirname(os.path.abspath(__file__)); FR = os.path.join(D, "frames"); C = os.path.join(D, "cards"); S = os.path.join(D, "segs"); os.makedirs(S, exist_ok=True)
SPEED = dict(intro=1.0, layers=1.5, explore=1.0, weather=1.2, section=1.15, ride=1.15, viewshed=1.0, los=1.0, peaks=1.2, dominance=1.0,
             drainage=1.0, sun=1.0, realestate=1.35, buildings=1.1, flight=1.25, flightsnap=1.3, flightfile=1.3, files=1.0, export=1.4, share=1.0, camera=1.0)
ORDER = list(SPEED)
ENC = ["-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30", "-movflags", "+faststart"]
def run(a): subprocess.run([FF, "-y", "-hide_banner", "-loglevel", "error"] + a, check=True)
def nframes(d): return len([f for f in os.listdir(d) if f.endswith(".jpg")])

# share = share + share2
sh = os.path.join(FR, "share_all"); shutil.rmtree(sh, ignore_errors=True); os.makedirs(sh)
i = 0
for d in ("share", "share2"):
    for f in sorted(x for x in os.listdir(os.path.join(FR, d)) if x.endswith(".jpg")):
        shutil.copy(os.path.join(FR, d, f), os.path.join(sh, f"{i:05d}.jpg")); i += 1

land, phone = [], []
def card(name, dur=3.5):
    for sfx, lst in (("", land), ("_p", phone)):
        o = os.path.join(S, f"card_{name}{sfx}.mp4")
        run(["-loop", "1", "-t", str(dur), "-i", os.path.join(C, f"card_{name}{sfx}.png"),
             "-vf", f"fps=30,format=yuv420p,fade=in:st=0:d=0.4,fade=out:st={dur-0.4}:d=0.4"] + ENC + [o]); lst.append(o)

card("open", 3.5)
for n in ORDER:
    for sfx, lst in (("", land), ("_p", phone)):
        o = os.path.join(S, f"title_{n}{sfx}.mp4")
        run(["-loop", "1", "-t", "2.2", "-i", os.path.join(C, f"title_{n}{sfx}.png"),
             "-vf", "fps=30,format=yuv420p,fade=in:st=0:d=0.3,fade=out:st=1.9:d=0.3"] + ENC + [o]); lst.append(o)
    src = os.path.join(FR, "share_all" if n == "share" else n)
    dur = nframes(src) / 30 / SPEED[n]
    raw = os.path.join(S, f"{n}_raw.mp4")
    run(["-framerate", "30", "-i", os.path.join(src, "%05d.jpg"),
         "-vf", f"setpts=PTS/{SPEED[n]},fps=30,format=yuv420p,fade=in:st=0:d=0.25,fade=out:st={dur-0.3:.3f}:d=0.3"] + ENC + [raw])
    show = min(dur - 0.8, 5.5)
    capf = lambda sfx: f"[1:v]format=rgba,fade=in:st=0.25:d=0.4:alpha=1,fade=out:st={show-0.5:.2f}:d=0.5:alpha=1[c]"
    o = os.path.join(S, f"{n}.mp4")
    run(["-i", raw, "-loop", "1", "-i", os.path.join(C, f"cap_{n}.png"),
         "-filter_complex", capf("") + ";[0:v][c]overlay=0:0:shortest=1[v]", "-map", "[v]"] + ENC + [o]); land.append(o)
    op = os.path.join(S, f"{n}_p.mp4")
    run(["-i", raw, "-loop", "1", "-i", os.path.join(C, f"cap_{n}_p.png"),
         "-filter_complex", "[0:v]split[a][b];[a]scale=-2:1920,crop=1080:1920,boxblur=30:3,eq=brightness=-0.25[bg];[b]scale=1080:-2[fg];"
         "[bg][fg]overlay=0:(H-h)/2[m];" + capf("_p") + ";[m][c]overlay=0:0:shortest=1,format=yuv420p[v]", "-map", "[v]"] + ENC + [op]); phone.append(op)
    print(n, f"{dur:.1f}s", flush=True)
card("close", 4.5)

for lst, out in ((land, "topo-il-demo.mp4"), (phone, "topo-il-demo-9x16.mp4")):
    lf = os.path.join(S, out + ".txt")
    open(lf, "w").write("".join(f"file '{p.replace(os.sep, '/')}'\n" for p in lst))
    run(["-f", "concat", "-safe", "0", "-i", lf, "-c", "copy", "-movflags", "+faststart", os.path.join(D, out)])
    print("wrote", out)
