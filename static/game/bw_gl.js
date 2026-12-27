// Loads before index.js. Godot compiles every version of every shader as soon as a material exists and waits for each one,
// which freezes Chrome on Windows for minutes. Here a program is only compiled once something is drawn with it, the browser
// compiles them side by side, and until one is ready the things it draws are left out. The game keeps its loading screen up
// while bwGL.left is above 0.
(() => {
	'use strict';
	const P = window.WebGL2RenderingContext && WebGL2RenderingContext.prototype;
	window.bwGL = { left: 0, total: 0, most: 2560 * 1440 };
	// The finished picture is copied to the screen every frame, which costs Firefox a lot on a 4K screen. The engine sizes its
	// canvas by the page's pixel ratio, so a ratio that keeps it under bwGL.most pixels is what it gets to see.
	const ratio = Object.getOwnPropertyDescriptor(window, 'devicePixelRatio');
	if (ratio && ratio.get && ratio.configurable) Object.defineProperty(window, 'devicePixelRatio', {
		configurable: true, enumerable: true, set: ratio.set,
		get: () => Math.min(ratio.get.call(window) || 1, Math.sqrt(bwGL.most / Math.max(1, innerWidth * innerHeight))),
	});
	if (!P) return;
	const SYNC = 0x9114, SIGNALED = 0x9119;
	const NONE = 0xFFFFFFFF, DONE = 0x91B1, LINK = 0x8B82, COMPILE = 0x8B81, UNIFORMS = 0x8B86;
	const real = {};
	for (const k of Object.getOwnPropertyNames(P)) {
		const d = Object.getOwnPropertyDescriptor(P, k);
		if (typeof d.value === 'function') real[k] = d.value;
	}
	const hook = (k, f) => { P[k] = f; };
	let gl = null, parallel = false, cur = null; // cur: the program the engine believes is in use
	const waiting = new Set();

	// ---- what a program will contain, read from its source ----
	const describe = b => {
		if (b.uniforms) return;
		const seen = new Map(), blocks = [];
		for (const s of b.shaders) {
			const src = s.bwSource || '', plain = src.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');
			const size = n => {
				if (/^\d+$/.test(n)) return +n;
				const m = new RegExp('#define\\s+' + n + '\\s+(\\d+)').exec(plain);
				return m ? +m[1] : 64;
			};
			for (const m of plain.matchAll(/\buniform\s+((?:\w+\s+)*?)(\w+)\s*(\{|;|=|\[\s*(\w+)\s*\]|,[^;{]*;)/g)) {
				if (m[3] === '{') { blocks.push(m[2]); continue; }
				if (!seen.has(m[2])) seen.set(m[2], m[4] ? size(m[4]) : 1);
				if (m[3][0] === ',') for (const n of m[3].slice(1, -1).split(',')) seen.set(n.trim(), 1);
			}
		}
		b.uniforms = [...seen].map(([name, size]) => ({ name: size > 1 ? name + '[0]' : name, size, type: 0x1406 }));
		b.blocks = [...new Set(blocks)];
	};
	const deferred = p => p && p.bw && p.bw.state < 2;

	// ---- compiling ----
	const compile = s => { if (s.bwLater) { s.bwLater = false; real.compileShader.call(gl, s); } };
	const mark = t => { // a short fingerprint of a source text
		let a = 0x811c9dc5, b = 0x1b873593;
		for (let i = 0; i < t.length; i++) { const c = t.charCodeAt(i); a = Math.imul(a ^ c, 16777619); b = Math.imul(b ^ c, 2246822519); }
		return (a >>> 0) + '.' + (b >>> 0) + '.' + t.length;
	};
	// Firefox cannot say whether a program is ready without waiting for it. There they are sent one at a time, each followed by
	// a fence that passes once the graphics process has worked through it, so the page itself never stands still.
	const queue = [];
	let sent = null, fence = null;
	const batch = []; // the others sent along with it while the loading screen is up
	const pump = () => {
		if (sent && waiting.has(sent)) {
			if (real.getSyncParameter.call(gl, fence, SYNC) !== SIGNALED) return false;
			finish(sent);
		}
		for (const q of batch.splice(0)) if (waiting.has(q)) finish(q);
		if (fence) real.deleteSync.call(gl, fence);
		const done = !!sent;
		sent = fence = null;
		while (queue.length) {
			const p = queue.shift();
			if (!waiting.has(p)) continue; // needed at once in the meantime, or deleted
			link(sent = p);
			for (let more = bwGL.hurry ? 5 : 0; more && queue.length; more--) { const q = queue.shift(); if (waiting.has(q)) { link(q); batch.push(q); } }
			fence = real.fenceSync.call(gl, 0x9117, 0);
			real.flush.call(gl);
			break;
		}
		return done;
	};
	const first = new Map(); // source -> the program compiling it now. A twin waits for it and then comes out of the browser's cache.
	const link = p => { p.bw.twin = null; p.bw.linked = true; p.bw.shaders.forEach(compile); real.linkProgram.call(gl, p); };
	const start = p => {
		const b = p.bw, key = b.shaders.map(s => mark(s.bwSource || '')).join(' ');
		const other = first.get(key);
		if (other && waiting.has(other)) b.twin = other;
		else { first.set(key, p); if (parallel) link(p); else queue.push(p); }
		b.state = 1;
		bwGL.total++;
		waiting.add(p);
		bwGL.left = waiting.size;
	};
	const finish = p => { // blocks if the browser is not done yet
		const b = p.bw;
		if (b.state === 0) start(p);
		if (b.twin || (!parallel && p !== sent && !p.bw.linked)) link(p);
		waiting.delete(p);
		bwGL.left = waiting.size;
		b.state = 2;
		if (!real.getProgramParameter.call(gl, p, LINK)) {
			console.error('Shader failed: ' + real.getProgramInfoLog.call(gl, p) + b.shaders.map(s => real.getShaderInfoLog.call(gl, s)).join('\n'));
			b.bad = true;
		}
		real.useProgram.call(gl, p);
		b.binds.forEach((to, name) => {
			const i = real.getUniformBlockIndex.call(gl, p, name);
			if (i !== NONE) real.uniformBlockBinding.call(gl, p, i, to);
		});
		const found = new Map(), find = n => { if (!found.has(n)) found.set(n, real.getUniformLocation.call(gl, p, n)); return found.get(n); };
		b.sets.forEach(([fn, args], name) => { const l = find(name); if (l) real[fn].call(gl, l, ...args); });
		const ids = p.uniformLocsById; // the engine side remembers our stand-ins: give it the real ones (undefined = not in use)
		if (ids) for (const id in ids) if (ids[id] && ids[id].bwName) ids[id] = find(ids[id].bwName) || undefined;
		b.sets.clear();
		b.shaders.forEach(s => { if (s.bwDrop) real.deleteShader.call(gl, s); });
	};
	const restore = () => { if (cur && !deferred(cur)) real.useProgram.call(gl, cur); else if (!cur) real.useProgram.call(gl, null); };
	const poll = () => {
		requestAnimationFrame(poll);
		if (!gl || (!waiting.size && !sent)) return;
		let any = false;
		if (!parallel) {
			any = pump();
			for (const p of waiting) if (p.bw.twin && !waiting.has(p.bw.twin)) { finish(p); any = true; break; }
			if (any) restore();
			return;
		}
		const until = performance.now() + 12;
		for (const p of [...waiting]) {
			if (p.bw.twin) { if (!waiting.has(p.bw.twin)) link(p); continue; }
			if (!real.getProgramParameter.call(gl, p, DONE)) continue;
			finish(p);
			any = true;
			if (performance.now() > until) break;
		}
		if (any) restore();
	};
	requestAnimationFrame(poll);

	// ---- shaders and programs ----
	hook('shaderSource', function (s, t) { s.bwSource = t; return real.shaderSource.call(this, s, t); });
	hook('compileShader', function (s) { gl = this; s.bwLater = true; });
	hook('getShaderParameter', function (s, k) { return s.bwLater && k === COMPILE ? true : real.getShaderParameter.call(this, s, k); });
	hook('getShaderInfoLog', function (s) { return s.bwLater ? '' : real.getShaderInfoLog.call(this, s); });
	hook('attachShader', function (p, s) { (p.bwShaders = p.bwShaders || []).push(s); s.bwUsed = p; return real.attachShader.call(this, p, s); });
	hook('detachShader', function (p, s) { if (!deferred(p)) return real.detachShader.call(this, p, s); });
	hook('deleteShader', function (s) { if (s && deferred(s.bwUsed)) s.bwDrop = true; else return real.deleteShader.call(this, s); });
	hook('linkProgram', function (p) {
		if (!gl || !bwGL.on) { gl = this; bwGL.on = true; parallel = !!this.getExtension('KHR_parallel_shader_compile'); }
		const shaders = p.bwShaders || [];
		// the big ones light the 3D world or move dust and smoke, and may be missing for a moment; the small ones (sky, copies, menus, bones) may not
		p.bw = { state: 0, shaders, sets: new Map(), binds: new Map(), big: shaders.some(s => (s.bwSource || '').length > 24000) };
	});
	hook('deleteProgram', function (p) {
		if (p && waiting.delete(p)) bwGL.left = waiting.size;
		if (p && p.bw) { const b = p.bw; if (b.state < 2) b.shaders.forEach(s => { if (s.bwDrop) real.deleteShader.call(this, s); }); b.state = 3; }
		if (cur === p) cur = null;
		return real.deleteProgram.call(this, p);
	});
	hook('getProgramParameter', function (p, k) {
		if (deferred(p)) {
			if (k === LINK) return true;
			if (k === UNIFORMS) { describe(p.bw); return p.bw.uniforms.length; }
			finish(p); restore();
		}
		return real.getProgramParameter.call(this, p, k);
	});
	hook('getProgramInfoLog', function (p) { return deferred(p) ? '' : real.getProgramInfoLog.call(this, p); });
	hook('getActiveUniform', function (p, i) { return deferred(p) ? p.bw.uniforms[i] : real.getActiveUniform.call(this, p, i); });
	hook('getUniformLocation', function (p, n) { return deferred(p) ? { bwName: n } : real.getUniformLocation.call(this, p, n); });
	hook('getUniformBlockIndex', function (p, n) {
		if (!deferred(p)) return real.getUniformBlockIndex.call(this, p, n);
		describe(p.bw);
		const i = p.bw.blocks.indexOf(n);
		return i < 0 ? NONE : i;
	});
	hook('uniformBlockBinding', function (p, i, to) { if (deferred(p)) p.bw.binds.set(p.bw.blocks[i], to); else return real.uniformBlockBinding.call(this, p, i, to); });
	hook('getAttribLocation', function (p, n) { if (deferred(p)) { finish(p); restore(); } return real.getAttribLocation.call(this, p, n); });
	hook('useProgram', function (p) { cur = p; if (!deferred(p)) return real.useProgram.call(this, p); });

	// ---- uniforms: remembered until the program exists. Afterwards only changes are passed on: the engine sends every
	// value again for every object, tens of thousands a frame, and in a browser each call is slow. ----
	const keep = (l, fn, args) => { if (l && l.bwName) cur.bw.sets.set(l.bwName, [fn, args]); };
	const same = (l, data, at, len) => { // compares with what this uniform holds, and remembers the new values
		const old = l.bwHas;
		if (!old || old.length !== len) { l.bwHas = new data.constructor(len); for (let i = 0; i < len; i++) l.bwHas[i] = data[at + i]; return false; }
		let i = 0;
		while (i < len && old[i] === data[at + i]) i++;
		if (i === len) return true;
		for (; i < len; i++) old[i] = data[at + i];
		return false;
	};
	for (const n of [1, 2, 3, 4]) for (const t of ['f', 'i', 'ui']) {
		const one = 'uniform' + n + t, many = one + 'v', f1 = real[one], fv = real[many];
		if (n === 1) hook(one, function (l, a) {
			if (deferred(cur)) return keep(l, one, [a]);
			if (!l || l.bwOne === a) return;
			l.bwOne = a; l.bwHas = null;
			f1.call(this, l, a);
		});
		else hook(one, function (l, a, b, c, d) {
			if (deferred(cur)) return keep(l, one, [a, b, c, d].slice(0, n));
			if (l) { l.bwOne = undefined; l.bwHas = null; f1.call(this, l, a, b, c, d); }
		});
		hook(many, function (l, data, at, len) {
			if (deferred(cur)) return keep(l, many, [data.slice(at || 0, len ? (at || 0) + len : undefined)]);
			if (!l) return;
			l.bwOne = undefined;
			const from = at || 0, count = len || data.length - from;
			if (count <= 16 ? same(l, data, from, count) : (l.bwHas = null)) return;
			if (at === undefined) fv.call(this, l, data); else fv.call(this, l, data, at, len);
		});
	}
	for (const k of Object.keys(real)) if (/^uniformMatrix/.test(k)) {
		const f = real[k];
		hook(k, function (l, flip, data, at, len) {
			if (deferred(cur)) return keep(l, k, [flip, data.slice(at || 0, len ? (at || 0) + len : undefined)]);
			if (!l) return;
			const from = at || 0, count = len || data.length - from;
			if (!flip && count <= 16 ? same(l, data, from, count) : (l.bwHas = null)) return;
			if (at === undefined) f.call(this, l, flip, data); else f.call(this, l, flip, data, at, len);
		});
	}

	// ---- textures: the same goes for binding what is already bound ----
	let unit = 0, active = 0; // the unit the engine means, and the one the browser knows about
	const bound = []; // unit -> target -> texture
	const settle = c => { if (active !== unit) { real.activeTexture.call(c, 0x84C0 + unit); active = unit; } };
	hook('activeTexture', function (u) { unit = u - 0x84C0; });
	hook('bindTexture', function (t, x) {
		const m = bound[unit] || (bound[unit] = new Map());
		if (m.get(t) === (x || null)) return;
		m.set(t, x || null);
		settle(this);
		return real.bindTexture.call(this, t, x);
	});
	hook('deleteTexture', function (x) {
		if (x) for (const m of bound) if (m) m.forEach((v, t) => { if (v === x) m.set(t, null); });
		return real.deleteTexture.call(this, x);
	});
	for (const k of Object.keys(real)) if (/^(tex|copyTex|compressedTex|generateMipmap|getTexParameter)/.test(k)) {
		const f = real[k];
		hook(k, function (...a) { settle(this); return f.apply(this, a); });
	}

	// ---- vertex arrays and buffers: again only the changes ----
	const plain = { on: [], step: [] }; // the state outside any vertex array
	let vao = null, state = plain, array = null, block = null;
	const slots = []; // uniform buffer slot -> buffer
	hook('bindVertexArray', function (v) {
		v = v || null;
		if (v === vao) return;
		vao = v;
		state = v ? v.bwState || (v.bwState = { on: [], step: [] }) : plain;
		return real.bindVertexArray.call(this, v);
	});
	hook('deleteVertexArray', function (v) { if (v && v === vao) { vao = null; state = plain; } return real.deleteVertexArray.call(this, v); });
	hook('enableVertexAttribArray', function (i) { if (state.on[i]) return; state.on[i] = true; return real.enableVertexAttribArray.call(this, i); });
	hook('disableVertexAttribArray', function (i) { if (!state.on[i]) return; state.on[i] = false; return real.disableVertexAttribArray.call(this, i); });
	hook('vertexAttribDivisor', function (i, n) { if ((state.step[i] || 0) === n) return; state.step[i] = n; return real.vertexAttribDivisor.call(this, i, n); });
	hook('bindBuffer', function (t, b) {
		b = b || null;
		if (t === 0x8892) { if (b === array) return; array = b; }
		else if (t === 0x8A11) { if (b === block) return; block = b; }
		return real.bindBuffer.call(this, t, b);
	});
	hook('bindBufferBase', function (t, i, b) {
		if (t === 0x8A11) { b = b || null; if (slots[i] === b && block === b) return; slots[i] = block = b; }
		return real.bindBufferBase.call(this, t, i, b);
	});
	hook('bindBufferRange', function (t, i, b, at, n) {
		if (t === 0x8A11) { slots[i] = undefined; block = b || null; }
		return real.bindBufferRange.call(this, t, i, b, at, n);
	});
	hook('deleteBuffer', function (b) {
		if (b) { if (b === array) array = null; if (b === block) block = null; for (let i = 0; i < slots.length; i++) if (slots[i] === b) slots[i] = undefined; }
		return real.deleteBuffer.call(this, b);
	});

	// ---- questions the engine asks once a frame: the browser would wait for the graphics card to answer ----
	let scissor = false, target = null;
	hook('enable', function (k) { if (k === 0xC11) scissor = true; return real.enable.call(this, k); });
	hook('disable', function (k) { if (k === 0xC11) scissor = false; return real.disable.call(this, k); });
	hook('bindFramebuffer', function (t, f) { if (t !== 0x8CA8) target = f || null; return real.bindFramebuffer.call(this, t, f); });
	hook('deleteFramebuffer', function (f) { if (f && f === target) target = null; return real.deleteFramebuffer.call(this, f); });
	hook('getParameter', function (k) { return k === 0xC11 ? scissor : k === 0x8CA6 ? target : real.getParameter.call(this, k); });

	// ---- drawing ----
	const ready = () => {
		const b = cur && cur.bw;
		if (!b || b.state >= 2) return !b || !b.bad;
		if (b.big) { if (b.state === 0) start(cur); return false; }
		finish(cur);
		return !b.bad;
	};
	for (const k of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) {
		const f = real[k];
		hook(k, function (a, b, c, d, e, g) { if (ready()) f.call(this, a, b, c, d, e, g); });
	}
	let feeding = false;
	hook('beginTransformFeedback', function (m) { feeding = ready(); if (feeding) real.beginTransformFeedback.call(this, m); });
	hook('endTransformFeedback', function () { if (feeding) real.endTransformFeedback.call(this); feeding = false; });
})();
