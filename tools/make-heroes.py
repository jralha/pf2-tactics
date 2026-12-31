"""Pack the heroes' body parts, held items and animations into one file that shares a single skeleton.

Usage: python -I tools/make-heroes.py <Adventurers 1.0 folder> <Adventurers 2.0 folder> <folder of pp-<id>/model.glb from poly.pizza> <output .glb>

The 23 bones that move the body rest the same way in both packs, so any head fits any body. Sources are in CREDITS.md.
"""
import io
import json
import struct
import sys
from pathlib import Path

import numpy as np
from PIL import Image

# The clips the game plays, from Adventurers 1.0.
CLIPS = '''Idle Unarmed_Idle 2H_Melee_Idle Walking_A Hit_A Death_A Block_Attack Throw Spellcast_Raise Spellcast_Shoot 1H_Melee_Attack_Chop
1H_Melee_Attack_Slice_Diagonal 1H_Melee_Attack_Slice_Horizontal 1H_Melee_Attack_Stab 2H_Melee_Attack_Chop 2H_Melee_Attack_Slice 2H_Melee_Attack_Stab
2H_Ranged_Shoot Dualwield_Melee_Attack_Slice Unarmed_Melee_Attack_Punch_A Unarmed_Melee_Attack_Kick'''.split()
STEEL, DARK, WOOD, GRIP, GOLD = '#b4bec8', '#7b848e', '#7a5233', '#5b3524', '#d0a040'
# Weapons from poly.pizza: id, length in the hand, how far up the grip is, how much thicker to make it, and colours from the bottom up.
FOUND = {
    'warhammer': ('UIXvQ73DS1', 1.6, 0.24, 1.25, [(0.3, GRIP), (0.72, WOOD), (1, STEEL)]), 'maul': ('bfj3-mQuRBS', 2.0, 0.34, 1, [(0.12, DARK), (0.3, GRIP), (0.585, WOOD), (1, DARK)]),
    'mace': ('z59Foset56', 1.3, 0.2, 1.1, [(0.22, GRIP), (0.62, WOOD), (1, STEEL)]), 'morningstar': ('1ZjD_STkbzS', 1.35, 0.16, 1.7, [(0.26, GRIP), (0.76, WOOD), (1, DARK)]),
    'spear': ('fH1zmvjPNx', 2.1, 0.4, 1.7, None), 'pike': ('CcIAY7h9aE', 2.9, 0.36, 1.4, [(0.82, WOOD), (1, STEEL)]), 'scythe': ('yE9TKCewO8', 2.2, 0.42, 1.1, None),
    'scimitar': ('JOjAJdTeZw', 1.4, 0.13, 1.2, [(0.22, GOLD), (1, STEEL)]), 'hatchet': ('o54NXjRI4V', 1.1, 0.25, 1.2, [(0.3, GRIP), (0.5, WOOD), (1, STEEL)]),
    'longsword': ('9lLmH8Et4K', 1.6, 0.12, 1.1, [(0.06, GOLD), (0.27, GRIP), (0.34, GOLD), (1, STEEL)]), 'shortsword': ('Ds2bJiNI5w', 1.1, 0.14, 1, [(0.26, GRIP), (0.36, DARK), (1, STEEL)]),
    'pick': ('UHZH2OoWCS', 1.2, 0.25, 1, [(0.7, WOOD), (1, STEEL)]), 'trident': ('fephtx6tRg', 2.0, 0.36, 1.2, [(0.58, WOOD), (1, STEEL)]), 'rapier': ('XDPIttaXk1', 1.6, 0.1, 1.8, [(0.13, GRIP), (0.2, GOLD), (1, STEEL)]),
    'sickle': ('tQOrJKM3pz', 1.0, 0.14, 1.3, [(0.3, GRIP), (1, STEEL)]), 'longbow': ('QnpqjLSKFU', 2.2, 0.5, 1, None),
}
FORMATS = {5121: 'u1', 5123: '<u2', 5125: '<u4', 5126: '<f4'}
WIDTHS = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}


class Source:
    def __init__(self, path: Path):
        data = path.read_bytes()
        if path.suffix == '.glb':
            length = struct.unpack('<I', data[12:16])[0]
            self.json, self.buffer = json.loads(data[20:20 + length]), data[28 + length:]
        else:
            self.json = json.loads(data)
            self.buffer = (path.parent / self.json['buffers'][0]['uri']).read_bytes()
        self.path, self.nodes = path, self.json['nodes']

    def read(self, index: int) -> np.ndarray:
        accessor = self.json['accessors'][index]
        view = self.json['bufferViews'][accessor['bufferView']]
        kind, width = np.dtype(FORMATS[accessor['componentType']]), WIDTHS[accessor['type']]
        start, stride = view.get('byteOffset', 0) + accessor.get('byteOffset', 0), view.get('byteStride', kind.itemsize * width)
        rows = np.ndarray((accessor['count'], width), kind, self.buffer, start, (stride, kind.itemsize))
        return rows.copy()

    def image(self) -> Image.Image:
        image = self.json['images'][0]
        if 'uri' in image:
            return Image.open(self.path.parent / image['uri'])
        view = self.json['bufferViews'][image['bufferView']]
        start = view.get('byteOffset', 0)
        return Image.open(io.BytesIO(self.buffer[start:start + view['byteLength']]))


def linear(color: str) -> np.ndarray:
    srgb = np.array([int(color[i:i + 2], 16) for i in (1, 3, 5)]) / 255
    return np.where(srgb <= 0.04045, srgb / 12.92, ((srgb + 0.055) / 1.055) ** 2.4)


def placing(node: dict) -> np.ndarray:
    if 'matrix' in node:
        return np.array(node['matrix']).reshape(4, 4).T
    x, y, z, w = node.get('rotation', [0, 0, 0, 1])
    turn = np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])
    result = np.eye(4)
    result[:3, :3] = turn * np.array(node.get('scale', [1, 1, 1]))
    result[:3, 3] = node.get('translation', [0, 0, 0])
    return result


def weapon(source: Source, length: float, grip: float, wide: float, colors: list | None) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Corners, normals and colours of a model turned so that +Y runs along it, with its grip at the origin."""
    points, normals, paint = [], [], []

    def visit(index: int, above: np.ndarray) -> None:
        node = source.nodes[index]
        matrix = above @ placing(node)
        for part in source.json['meshes'][node['mesh']]['primitives'] if 'mesh' in node else []:
            corners = source.read(part['indices']).ravel() if 'indices' in part else np.arange(source.json['accessors'][part['attributes']['POSITION']]['count'])
            points.append(source.read(part['attributes']['POSITION'])[corners] @ matrix[:3, :3].T + matrix[:3, 3])
            # Hard edges suit the pixel look, and some models have no normals of their own.
            a, b, c = points[-1].reshape(-1, 3, 3).transpose(1, 0, 2)
            normals.append(np.cross(b - a, c - a).repeat(3, 0))
            look = source.json['materials'][part['material']].get('pbrMetallicRoughness', {})
            flat = np.tile(look.get('baseColorFactor', [1, 1, 1, 1])[:3], (len(corners), 1))
            if 'baseColorTexture' in look and not colors:
                # One colour for each face, from the middle of its part of the picture.
                picture = np.asarray(source.image().convert('RGB')) / 255
                middle = (source.read(part['attributes']['TEXCOORD_0'])[corners].reshape(-1, 3, 2).mean(1) % 1 * picture.shape[1::-1]).astype(int)
                flat = flat * np.power(picture[middle[:, 1], middle[:, 0]], 2.2).repeat(3, 0)
            paint.append(flat)
        for child in node.get('children', []):
            visit(child, matrix)

    for top in source.json['scenes'][0]['nodes']:
        visit(top, np.eye(4))
    at, facing, color = (np.concatenate(x).astype(float) for x in (points, normals, paint))
    if np.argmax(np.ptp(at, 0)) == 2:
        # Lies along Z with the grip in front.
        turn = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])
        at, facing = at @ turn.T, facing @ turn.T
    low, size = at.min(0), np.ptp(at, 0)
    if colors:
        height = (at[:, 1].reshape(-1, 3).mean(1).repeat(3) - low[1]) / size[1]
        color = np.array([linear(next(c for top, c in colors if h <= top)) for h in height])
    # The shaft is centred on the hand, wherever the head reaches.
    away = np.abs(at[:, 1] - low[1] - grip * size[1])
    shaft = at[away < away.min() + size[1] * 0.05]
    middle = (shaft.min(0) + shaft.max(0)) / 2
    middle[1] = low[1] + grip * size[1]
    facing /= np.maximum(np.linalg.norm(facing, axis=1, keepdims=True), 1e-9)
    return (at - middle) * (length / size[1]) * [wide, 1, wide], facing, color


class Pack:
    def __init__(self):
        self.data = bytearray()
        self.json = {'asset': {'version': '2.0'}, 'scene': 0, 'scenes': [{'nodes': []}], 'nodes': [], 'meshes': [], 'materials': [], 'textures': [], 'images': [],
                     'samplers': [{'magFilter': 9728, 'minFilter': 9728}], 'accessors': [], 'bufferViews': [], 'animations': [], 'skins': []}
        self.materials: dict[str, int] = {}

    def add(self, key: str, item: dict) -> int:
        self.json[key].append(item)
        return len(self.json[key]) - 1

    def view(self, raw: bytes) -> int:
        self.data += b'\0' * (-len(self.data) % 4)
        index = self.add('bufferViews', {'buffer': 0, 'byteOffset': len(self.data), 'byteLength': len(raw)})
        self.data += raw
        return index

    def write(self, rows: np.ndarray, kind: str, bounds=False, normalized=False) -> int:
        code = next(c for c, f in FORMATS.items() if np.dtype(f) == rows.dtype)
        item = {'bufferView': self.view(rows.tobytes()), 'componentType': code, 'count': len(rows), 'type': kind}
        if normalized:
            item['normalized'] = True
        if bounds:
            item['min'], item['max'] = rows.min(0).tolist(), rows.max(0).tolist()
        return self.add('accessors', item)

    def material(self, name: str, image: Image.Image) -> int:
        """A palette is eight columns by four rows of vertical gradients, so a small copy loses nothing."""
        if name not in self.materials:
            small = io.BytesIO()
            image.convert('RGB').resize((64, 256), Image.Resampling.NEAREST).save(small, 'PNG', optimize=True)
            source = self.add('images', {'bufferView': self.view(small.getvalue()), 'mimeType': 'image/png', 'name': name})
            texture = self.add('textures', {'sampler': 0, 'source': source})
            self.materials[name] = self.add('materials', {'name': name, 'pbrMetallicRoughness': {'baseColorTexture': {'index': texture}, 'metallicFactor': 0}})
        return self.materials[name]

    def mesh(self, source: Source, index: int, name: str, material: int, joints: dict[int, int] | None = None) -> int:
        parts = []
        for part in source.json['meshes'][index]['primitives']:
            fields = part['attributes']
            attributes = {'POSITION': self.write(source.read(fields['POSITION']), 'VEC3', bounds=True), 'NORMAL': self.write(source.read(fields['NORMAL']), 'VEC3'),
                          'TEXCOORD_0': self.write(source.read(fields['TEXCOORD_0']), 'VEC2')}
            if joints is not None:
                old, weights = source.read(fields['JOINTS_0']), source.read(fields['WEIGHTS_0'])
                lost = [j for j in np.unique(old[weights > 0]) if int(j) not in joints]
                assert not lost, f'{name} moves with bones that are not kept: {lost}'
                attributes['JOINTS_0'] = self.write(np.vectorize(lambda j: joints.get(int(j), 0))(old).astype('u1'), 'VEC4')
                attributes['WEIGHTS_0'] = self.write(np.round(weights * 255).astype('u1'), 'VEC4', normalized=True)
            parts.append({'attributes': attributes, 'indices': self.write(source.read(part['indices']), 'SCALAR'), 'material': material})
        return self.add('meshes', {'name': name, 'primitives': parts})

    def save(self, path: Path) -> None:
        self.json['buffers'] = [{'byteLength': len(self.data)}]
        head = json.dumps(self.json, separators=(',', ':')).encode()
        head += b' ' * (-len(head) % 4)
        self.data += b'\0' * (-len(self.data) % 4)
        total = 28 + len(head) + len(self.data)
        path.write_bytes(struct.pack('<4sII', b'glTF', 2, total) + struct.pack('<I4s', len(head), b'JSON') + head + struct.pack('<I4s', len(self.data), b'BIN\0') + self.data)


def main() -> None:
    first, second, found, out = (Path(a) for a in sys.argv[1:5])
    people = {p.stem: Source(p) for p in sorted(second.glob('**/Characters/gltf/*.glb'))}
    older = {p.stem: Source(p) for p in sorted(first.glob('**/Characters/gltf/*.glb'))}
    pack, rig = Pack(), people['Knight']

    # One skeleton.
    joint_ids = rig.json['skins'][0]['joints']
    order = [rig.nodes[i]['name'] for i in joint_ids]
    at = {name: pack.add('nodes', {k: v for k, v in rig.nodes[i].items() if k in ('name', 'translation', 'rotation', 'scale')}) for name, i in zip(order, joint_ids)}
    for name, i in zip(order, joint_ids):
        children = [at[rig.nodes[c]['name']] for c in rig.nodes[i].get('children', []) if rig.nodes[c].get('name') in at]
        if children:
            pack.json['nodes'][at[name]]['children'] = children
    inverse = pack.write(rig.read(rig.json['skins'][0]['inverseBindMatrices']), 'MAT4')
    skin = pack.add('skins', {'joints': [at[n] for n in order], 'inverseBindMatrices': inverse, 'skeleton': at['root']})
    root = pack.add('nodes', {'name': 'Rig', 'children': [at['root']]})
    pack.json['scenes'][0]['nodes'].append(root)

    def body(source: Source, palette: str, prefix: str, keep=lambda name: True) -> None:
        names = [source.nodes[i]['name'] for i in source.json['skins'][0]['joints']]
        joints = {i: order.index(n) for i, n in enumerate(names) if n in order}
        material = pack.material(palette, source.image())
        for node in source.nodes:
            if 'mesh' in node and 'skin' in node and keep(node['name']):
                name = prefix + node['name']
                pack.json['nodes'][root]['children'].append(pack.add('nodes', {'name': name, 'mesh': pack.mesh(source, node['mesh'], name, material, joints), 'skin': skin}))

    for name, source in people.items():
        # The hooded rogue differs from the other one only in the head.
        body(source, source.json['materials'][0]['name'], '', lambda n, hooded=name == 'Rogue_Hooded': not hooded or n.endswith(('Head', 'Mask')))
    for name, source in older.items():
        body(source, f'{source.json["materials"][0]["name"].split("_")[0]}1', 'Old', lambda n: 'Head' in n and 'Barbarian' not in n)

    # Things to hold. Their own origin is the grip.
    shelf = pack.add('nodes', {'name': 'Items', 'children': []})
    pack.json['scenes'][0]['nodes'].append(shelf)
    def item(source: Source, name: str, palette: str) -> None:
        node = next(n for n in source.nodes if 'mesh' in n)
        material = pack.material(palette, source.image())
        placed = {k: v for k, v in node.items() if k in ('translation', 'rotation', 'scale')}
        pack.json['nodes'][shelf]['children'].append(pack.add('nodes', {'name': f'item_{name}', 'mesh': pack.mesh(source, node['mesh'], name, material), **placed}))
    for path in sorted(second.glob('**/Assets/gltf/*.gltf')):
        if path.stem in ('axe_1handed', 'axe_2handed', 'bow_withString', 'dagger', 'shield_badge_color', 'shield_round_color', 'shield_spikes_color', 'shield_square_color', 'spellbook_closed', 'staff', 'sword_2handed', 'sword_2handed_color'):
            source = Source(path)
            item(source, path.stem, source.json['materials'][0]['name'].split('_')[0])
    paint = pack.add('materials', {'name': 'paint', 'pbrMetallicRoughness': {'metallicFactor': 0}})
    for name, (model, *form) in FOUND.items():
        corners = np.hstack(weapon(Source(found / f'pp-{model}' / 'model.glb'), *form)).round(4)
        unique, index = np.unique(corners, axis=0, return_inverse=True)
        attributes = {'POSITION': pack.write(unique[:, :3].astype('<f4'), 'VEC3', bounds=True), 'NORMAL': pack.write(unique[:, 3:6].astype('<f4'), 'VEC3'),
                      'COLOR_0': pack.write(np.round(np.hstack([unique[:, 6:9], np.ones((len(unique), 1))]).clip(0, 1) * 255).astype('u1'), 'VEC4', normalized=True)}
        mesh = pack.add('meshes', {'name': name, 'primitives': [{'attributes': attributes, 'indices': pack.write(index.reshape(-1, 1).astype('<u2'), 'SCALAR'), 'material': paint}]})
        pack.json['nodes'][shelf]['children'].append(pack.add('nodes', {'name': f'item_{name}', 'mesh': mesh}))

    # Animations, without tracks that never leave the resting pose.
    clips = older['Knight']
    for clip in clips.json['animations']:
        if clip['name'] not in CLIPS:
            continue
        channels, samplers, times = [], [], {}
        for channel in clip['channels']:
            bone, path = clips.nodes[channel['target']['node']]['name'], channel['target']['path']
            if bone not in at:
                continue
            sampler = clip['samplers'][channel['sampler']]
            values, rest = clips.read(sampler['output']), pack.json['nodes'][at[bone]].get(path, {'translation': [0, 0, 0], 'rotation': [0, 0, 0, 1], 'scale': [1, 1, 1]}[path])
            if min(np.abs(values - rest).max(), np.abs(values + rest).max() if path == 'rotation' else 9) < 1e-4:
                continue
            if sampler['input'] not in times:
                times[sampler['input']] = pack.write(clips.read(sampler['input']), 'SCALAR', bounds=True)
            samplers.append({'input': times[sampler['input']], 'output': pack.write(values, f'VEC{values.shape[1]}'), 'interpolation': sampler.get('interpolation', 'LINEAR')})
            channels.append({'sampler': len(samplers) - 1, 'target': {'node': at[bone], 'path': path}})
        pack.add('animations', {'name': clip['name'], 'channels': channels, 'samplers': samplers})
    missing = set(CLIPS) - {a['name'] for a in pack.json['animations']}
    assert not missing, f'missing clips: {missing}'

    pack.save(out)
    print(f'{out}: {out.stat().st_size // 1024} KB')
    print('parts', [n['name'] for n in pack.json['nodes'] if 'skin' in n])
    print('items', [n['name'] for n in pack.json['nodes'] if n['name'].startswith('item_')])


main()
