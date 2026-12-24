"""Converts OpenCV's haarcascade_frontalface_default.xml (Intel License, see public/models/HAAR_LICENSE.txt)
into the compact JSON that src/lib/faces.ts reads: [stages: [threshold, [[featureIndex, threshold, left, right], ...]]], features: [[x, y, w, h, weight], ...]].
Usage: build_haar.py <cascade.xml> <out.json>"""
import sys, json, xml.etree.ElementTree as ET
root = ET.parse(sys.argv[1]).getroot()[0]
W, H = int(root.find('width').text), int(root.find('height').text)
stages = []
for st in root.find('stages'):
    th = float(st.find('stageThreshold').text)
    weak = []
    for wc in st.find('weakClassifiers'):
        nodes = wc.find('internalNodes').text.split()
        leaves = wc.find('leafValues').text.split()
        assert len(nodes) == 4, 'stump cascades only'
        weak.append([int(nodes[2]), float(nodes[3]), float(leaves[0]), float(leaves[1])])
    stages.append([th, weak])
feats = []
for f in root.find('features'):
    rects = [[float(v) for v in r.text.split()] for r in f.find('rects')]
    assert f.find('tilted') is None or f.find('tilted').text.strip() == '0'
    feats.append(rects)
json.dump({'w': W, 'h': H, 'stages': stages, 'features': feats}, open(sys.argv[2], 'w'), separators=(',', ':'))
print(len(stages), 'stages', sum(len(s[1]) for s in stages), 'weak', len(feats), 'features')
