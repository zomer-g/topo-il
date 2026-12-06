import os, subprocess, json, shutil, sys
import imageio_ffmpeg
FF = imageio_ffmpeg.get_ffmpeg_exe()
D = os.path.dirname(os.path.abspath(__file__)); FR = os.path.join(D, "frames"); C = os.path.join(D, "cards"); S = os.path.join(D, "segs"); os.makedirs(S, exist_ok=True)
SPEED = dict(intro=1.0, ui=1.2, bases=1.3, timelapse=1.0, satlayers=1.3, explore=1.0, weather=1.3, section=1.2, measure=1.2,
             ride=1.3, viewshed=1.1, peaks=1.3, drainage=1.1, sun=1.1, realestate=1.35, buildings=1.2, over=1.3, flightsnap=1.35,
             export=1.4, share=1.0)
ORDER = list(SPEED)
ENC = ["-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-r", "30", "-movflags", "+faststart"]
def run(a): subprocess.run([FF, "-y", "-hide_banner", "-loglevel", "error"] + a, check=True)
def nframes(d): return len([f for f in os.listdir(d) if f.endswith(".jpg")])

land, phone = [], []
def card(name, dur=3.5):
    for sfx, lst in (("", land), ("_p", phone)):
        o = os.path.join(S, f"card_{name}{sfx}.mp4")
        run(["-loop", "1", "-t", str(dur), "-i", os.path.join(C, f"card_{name}{sfx}.png"),
             "-vf", f"fps=30,format=yuv420p,fade=in:st=0:d=0.4,fade=out:st={dur-0.4}:d=0.4"] + ENC + [o]); lst.append(o)

card("open", 3.5)
for n in ORDER:
    src = os.path.join(FR, n)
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

for lst, out in ((land, "mapa-laam-demo.mp4"), (phone, "mapa-laam-demo-9x16.mp4")):
    lf = os.path.join(S, out + ".txt")
    open(lf, "w").write("".join(f"file '{p.replace(os.sep, '/')}'\n" for p in lst))
    run(["-f", "concat", "-safe", "0", "-i", lf, "-c", "copy", "-movflags", "+faststart", os.path.join(D, out)])
    print("wrote", out)
