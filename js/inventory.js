// Minecraft-style inventory screen (creative palette).
// Open with E: pick a block from the palette (it sticks to your cursor),
// then click a hotbar slot to put it there. You can also move items around
// the hotbar: click a filled slot to pick its item up, click another slot
// to swap/move it there (closing the menu puts it back). Right-click a
// hotbar slot selects it.
import { getTileDataURL } from './textures.js';
import { getBlockDef } from './blocks.js';

export class InventoryUI {
  constructor({ paletteIds, getHotbarBlocks, getSelectedSlot, onAssign, onSelectSlot, onSetSlot }) {
    this.paletteIds = paletteIds;
    this.getHotbarBlocks = getHotbarBlocks;
    this.getSelectedSlot = getSelectedSlot;
    this.onAssign = onAssign;
    this.onSelectSlot = onSelectSlot;
    this.onSetSlot = onSetSlot;
    this.cursorId = null;
    this.cursorOrigin = null; // 'palette' | 'hotbar'
    this.cursorSlot = null;   // origin slot when picked up from the hotbar

    this.root = document.getElementById('inventory');
    this.paletteEl = document.getElementById('inv-palette');
    this.hotbarRowEl = document.getElementById('inv-hotbar-row');
    this.cursorEl = document.getElementById('inv-cursor');

    this._buildPalette();
    document.addEventListener('mousemove', (e) => {
      if (this.cursorId && this.cursorEl) {
        this.cursorEl.style.left = `${e.clientX - 20}px`;
        this.cursorEl.style.top = `${e.clientY - 20}px`;
      }
    });
  }

  _iconImg(id) {
    const def = getBlockDef(id);
    const file = def?.tiles?.side || def?.tiles?.top;
    if (!file) return null;
    const img = document.createElement('img');
    img.src = getTileDataURL(file, 64);
    img.alt = def.name || '';
    img.draggable = false;
    return img;
  }

  _buildPalette() {
    if (!this.paletteEl) return;
    this.paletteEl.innerHTML = '';
    for (const id of this.paletteIds) {
      const def = getBlockDef(id);
      const slot = document.createElement('div');
      slot.className = 'inv-slot';
      slot.title = def?.name || String(id);
      slot.dataset.blockId = id;
      const img = this._iconImg(id);
      if (img) slot.appendChild(img);
      slot.addEventListener('click', () => {
        if (this.paletteEnabled === false) return;
        // Holding a hotbar item: clicking the palette puts it back home.
        if (this.cursorOrigin === 'hotbar' && this.cursorId) {
          try { this.onSetSlot?.(this.cursorSlot, this.cursorId); } catch {}
          this.cursorId = null; this.cursorOrigin = null; this.cursorSlot = null;
          this._renderCursor(); this._markPalette(); this.renderHotbarRow();
          return;
        }
        this.cursorId = this.cursorId === id ? null : id;
        this.cursorOrigin = this.cursorId ? 'palette' : null;
        this.cursorSlot = null;
        this._renderCursor();
        this._markPalette();
      });
      this.paletteEl.appendChild(slot);
    }
  }

  _markPalette() {
    if (!this.paletteEl) return;
    for (const el of this.paletteEl.children) {
      el.classList.toggle('cursor-picked', Number(el.dataset.blockId) === this.cursorId);
    }
  }

  _renderCursor() {
    if (!this.cursorEl) return;
    if (!this.cursorId) {
      this.cursorEl.classList.add('hidden');
      this.cursorEl.innerHTML = '';
      return;
    }
    this.cursorEl.innerHTML = '';
    const img = this._iconImg(this.cursorId);
    if (img) this.cursorEl.appendChild(img);
    this.cursorEl.classList.remove('hidden');
  }

  // Click-to-pick-up / click-to-swap moving of hotbar items.
  _hotbarClick(i) {
    const blocks = this.getHotbarBlocks();
    if (this.cursorId) {
      if (this.cursorOrigin === 'hotbar') {
        const carried = this.cursorId;
        const from = this.cursorSlot;
        const existing = blocks[i] ?? null;
        try { this.onSetSlot(from, existing); } catch {}
        try { this.onSetSlot(i, carried); } catch {}
        this.cursorId = null; this.cursorOrigin = null; this.cursorSlot = null;
        this._renderCursor();
        this.renderHotbarRow();
        return;
      }
      // Palette cursor: assign (kept on the cursor for repeat placing).
      this.onAssign(i, this.cursorId);
      return;
    }
    const id = blocks[i] ?? null;
    if (id) {
      this.cursorId = id;
      this.cursorOrigin = 'hotbar';
      this.cursorSlot = i;
      try { this.onSetSlot(i, null); } catch {}
      this._renderCursor();
    } else {
      this.onSelectSlot(i);
    }
    this.renderHotbarRow();
  }

  renderHotbarRow() {
    if (!this.hotbarRowEl) return;
    this.hotbarRowEl.innerHTML = '';
    this.getHotbarBlocks().forEach((id, i) => {
      const slot = document.createElement('div');
      slot.className = 'inv-slot' + (i === this.getSelectedSlot() ? ' selected' : '');
      slot.title = getBlockDef(id)?.name || String(id);
      const img = this._iconImg(id);
      if (img) slot.appendChild(img);
      slot.addEventListener('click', () => this._hotbarClick(i));
      slot.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        this.onSelectSlot(i);
      });
      this.hotbarRowEl.appendChild(slot);
    });
  }

  setPaletteEnabled(enabled) {
    this.paletteEnabled = enabled;
    if (this.paletteEl) this.paletteEl.style.display = enabled ? '' : 'none';
    const sep = this.root?.querySelector('.inv-sep');
    if (sep) sep.style.display = enabled ? '' : 'none';
    if (!enabled) {
      this.cursorId = null;
      this.cursorOrigin = null;
      this.cursorSlot = null;
      this._renderCursor();
      this._markPalette();
    }
  }

  open() {
    if (this.root) this.root.classList.remove('hidden');
    this._markPalette();
    this.renderHotbarRow();
  }

  close() {
    // A hotbar item still on the cursor goes back to its origin slot.
    if (this.cursorOrigin === 'hotbar' && this.cursorId && this.cursorSlot != null) {
      try { this.onSetSlot?.(this.cursorSlot, this.cursorId); } catch {}
    }
    if (this.root) this.root.classList.add('hidden');
    this.cursorId = null;
    this.cursorOrigin = null;
    this.cursorSlot = null;
    this._renderCursor();
  }

  isOpen() {
    return !!this.root && !this.root.classList.contains('hidden');
  }
}
