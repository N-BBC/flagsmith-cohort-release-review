"""Render a short annotated video from a fresh, asserted CLI demo run."""

import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

from PIL import Image, ImageDraw, ImageFont
import imageio_ffmpeg
import tiktoken


ROOT = Path(__file__).resolve().parent.parent
BG = '#101924'
PANEL = '#182737'
TEXT = '#ECF3FA'
MUTED = '#A8BED3'
GREEN = '#80E2AC'
RED = '#FF9B9B'


def font(size, mono=False):
    windows = Path(os.getenv('WINDIR', 'C:/Windows')) / 'Fonts'
    linux = Path('/usr/share/fonts/truetype/dejavu')
    fonts = [windows / ('consola.ttf' if mono else 'segoeui.ttf'),
             linux / ('DejaVuSansMono.ttf' if mono else 'DejaVuSans.ttf')]
    for path in fonts:
        if path.exists():
            return ImageFont.truetype(str(path), size)
    return ImageFont.load_default(size=size)


def make_screen(title, subtitle, lines, footer, destination):
    image = Image.new('RGB', (1280, 720), BG)
    draw = ImageDraw.Draw(image)
    draw.text((72, 62), title, fill=TEXT, font=font(48))
    draw.text((75, 143), subtitle, fill=MUTED, font=font(25))
    draw.rounded_rectangle((73, 215, 1207, 590), radius=18, fill=PANEL)
    for index, (line, color) in enumerate(lines):
        draw.text((108, 254 + 56 * index), line, fill=color, font=font(26, mono=True))
    draw.text((76, 640), footer, fill=MUTED, font=font(23))
    image.save(destination)


def decision_rows(receipt):
    rows = [('probe         expected    observed', MUTED)]
    for check in receipt['checks']:
        expected = 'on' if check['expected'] else 'off'
        observed = ('on' if check['observed'] else 'off') if 'observed' in check else 'unverified'
        color = RED if observed != expected else TEXT
        rows.append((f"{check['probe']:<14}{expected:<12}{observed}", color))
    rows.append((f"Decision: {receipt['decision'].upper()}", GREEN if receipt['decision'] == 'allow' else RED))
    return rows


def render():
    cli = os.getenv('REVIEW_FLAGSMITH_CLI', 'flagsmith')
    version = subprocess.check_output([cli, '--version'], text=True).strip()
    demo = subprocess.check_output(['node', 'demo/run.mjs', '--measure-text'], cwd=ROOT, text=True)
    results = json.loads(demo)
    measure = results['measurement']
    encoding = tiktoken.get_encoding('o200k_base')
    narrow_tokens = len(encoding.encode(measure['projectedText']))
    full_tokens = len(encoding.encode(measure['unfilteredText']))
    with tempfile.TemporaryDirectory(prefix='flagsmith-demo-') as folder:
        tmp = Path(folder)
        screens = [
            ('Review a canary before promotion', f'{version} against a simulated SDK API on loopback', [
                ('$ node demo/run.mjs', GREEN),
                ('Target: staging / invoice_preview', TEXT),
                ('Policy: anonymous off, pilot on, control off', TEXT),
                ('CLI: flagsmith evaluate invoice_preview --jq .enabled', TEXT),
                ('Identity probes are transient.', MUTED),
            ], 'The agent compares effective flag state with the release plan.'),
            ('All three probes agree', 'The helper returns a compact decision with receipt evidence.',
             decision_rows(results['aligned']), 'The release owner reviews the result and decides whether to promote.'),
            ('The control sees the preview', 'The fixture now exposes the feature to an unintended identity.',
             decision_rows(results['leak']), 'Hold promotion. Review targeting and override order.'),
            ('Unavailable data blocks promotion', 'The fixture returns an SDK error for the control probe.',
             decision_rows(results['unavailable']), 'Check the target SDK binding, then rerun the review.'),
            ('Only the enabled bit leaves the CLI', 'Three successful probes from the same local CLI demo', [
                (f"Full JSON: {measure['unfilteredBytes']} bytes / {full_tokens} tokens", MUTED),
                (f"Projected .enabled: {measure['projectedBytes']} bytes / {narrow_tokens} tokens", GREEN),
                ('Each evaluation still uses the SDK endpoint.', TEXT),
                ('The local fixture supplies synthetic flag data.', TEXT),
            ], 'Token counts cover CLI stdout using o200k_base.'),
        ]
        schedule = []
        for i, (title, subtitle, lines, footer) in enumerate(screens):
            name = f'screen-{i}.png'
            make_screen(title, subtitle, lines, footer, tmp / name)
            schedule.extend((f"file '{name}'", 'duration 6'))
        schedule.append(f"file 'screen-{len(screens) - 1}.png'")
        (tmp / 'schedule.txt').write_text('\n'.join(schedule) + '\n', encoding='utf-8')
        encoder = shutil.which('ffmpeg') or imageio_ffmpeg.get_ffmpeg_exe()
        subprocess.run([encoder, '-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0',
                        '-i', 'schedule.txt', '-t', str(6 * len(screens)), '-r', '24', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
                        '-movflags', '+faststart', str(ROOT / 'demo' / 'cohort-release-review.mp4')],
                       cwd=tmp, check=True)
    print(f'CLI stdout tokens {full_tokens} to {narrow_tokens} on o200k_base.')


if __name__ == '__main__':
    render()
