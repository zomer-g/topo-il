import sys, os
from PIL import Image
d = sys.argv[1]; fs = sorted(f for f in os.listdir(d) if f.endswith('.jpg'))
k = int(sys.argv[2]) if len(sys.argv) > 2 else 6
pick = [fs[int(i * (len(fs) - 1) / (k - 1))] for i in range(k)]
ims = [Image.open(os.path.join(d, f)).resize((640, 360)) for f in pick]
cols = 2; rows = (k + 1) // 2; out = Image.new('RGB', (640 * cols, 360 * rows))
for i, im in enumerate(ims): out.paste(im, ((i % cols) * 640, (i // cols) * 360))
out.save(d.rstrip('/\\') + '_strip.jpg', quality=85); print(len(fs), 'frames', pick)
