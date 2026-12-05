import { itemTextParticle, loc } from './patch.js';
import { APQuestMenu } from "./questMenu.js";
import { TextParticle } from "./textParticle.js";
import { patchEvents } from "./events.js";
import { APPickup, BossDrop, HoloXDrop, FallsWeapon, SmallPickup } from "./pickup.js";
import { getIcon, getBackedHoloX } from './icon.js';
import { ConsoleMenu, xmlEsc } from "./consoleMenu.js";
import { Link } from './link.js';
import * as Feat from "./feat.js";
import { randomiseBGs, drawRandomBG } from './bgrando.js';

function style(node, state) {
	if (node.type === 'item')
		return node.item.progression ? 'magenta' : node.item.useful ? 'blue' : node.item.trap ? 'red' : 'cyan';
	if (node.type === 'player')
		return node.player.slot === state.client.players.self.slot ? 'magenta' : 'yellow';
	return {location: 'green', entrance: 'yellow'}[node.type];
}

function css(style) {
	return {
		bold: 'font-weight:bold',
		underline: 'text-decoration:underline',
		green: 'color:#0f0',
		black: 'color:#000;background-color:#fffa'
	}[style] || (!style || style.endsWith('_bg')) ? '' : 'color:' + style;
}

export class ArchipelagoState {
	#lastDeath = 0;
	#setInitialTags;
	feats = 0n;
	#newFeats = 0n;
	#lastFeat = 0;
	#goal;
	#goalVerified;
	#id;
	#receivedDamageLinkPoints;
	#damageLinkOutputBuffer = 0;
	#preAirconVelocity = Vector2.zero;
	#inAircon;
	#saveKey;
	#forcePopup;
	#itemCrystals = 0;
	palette = 0;
	#gameCrystals = 0;
	#crystalsToSend = 0;
	#crystalSendTime = 0;
	#dueCrystalPopup = 0;
	#overheadTextPopupDelay;
	#bombs = 0;
	#flareWeapons = 0;
	progressiveLevels = [0, 1];
	#reconnectTime;
	reconnecting = false;
	#itemsHandled = 0;
	#helps = 0;
	#helpsSpent = 0;
	#essence = 0;
	#bigCrystals = 0;
	coins = 0;
	coinsSpent = 0;
	#dueCoinPopup = 0;
	#coinsByQuantity;
	#pendingEnemies = [];
	#pendingCausedEnemies = [];
	#musicMap = {};
	#sfxMap = {};
	online = {};
	bufferedHearts = 0;
	casinoKey = Infinity;
	nnqChars = 0;
	saves = {
		nuinui: {},
		random: {},
		maiden: {}
	};
	availableLevels = {
		nuinui: new Set(),
		random: new Set(),
		maiden: new Set(),
	};
	incomingDeath = false;
	#checking = [];
	#toScout = [];
	scouts = {};
	localIgnoreLocations = [];
	chat = [];
	noelCanCharge = false;
	hasGun = false;
	firstWeapon;
	#cachedText;
	#cachedTextObject;
	#connectMenu;

	constructor(slotData, reconnect, connectMenu) {
		this.slotData = slotData;
		this.reconnect = reconnect;
		this.#connectMenu = connectMenu;
		patchEvents();
		if (slotData.mr) {
			const musicA = NNM.game.assets.bgmData.map(bgm => bgm.id).filter(id => id !== 'waterfall' && !NNM.customMusicData[id]?.excludeFromRandomizerPool), rng = createLCG(slotData.mr);
			musicA.sort();
			const musicB = [...musicA];
			for (let i = musicB.length - 1; i > 0; i--) {
				const j = 0|(rng() * (i + 1));
				[musicB[i], musicB[j]] = [musicB[j], musicB[i]];
			}
			for (const i in musicA)
				this.#musicMap[musicA[i]] = musicB[i];
		}
		if (slotData.sr) {
			const sfxA = NNM.game.assets.audioList.filter(a => a.buffer.duration < 2).map(a => a.id), rng = createLCG(slotData.sr);
			sfxA.sort();
			const sfxB = [...sfxA];
			for (let i = sfxB.length - 1; i > 0; i--) {
				const j = 0|(rng() * (i + 1));
				[sfxB[i], sfxB[j]] = [sfxB[j], sfxB[i]];
			}
			for (const i in sfxA)
				this.#sfxMap[sfxA[i]] = sfxB[i];
		}
		if (slotData.boss.nnq) {
			while (slotData.boss.nnq.length < 21) slotData.boss.nnq.push('None');
		}
	}

	get tags() {
		return Object.values(this.link).map(l => l.tag).filter(t => t);
	}

	updateTags() {
		try { this.client.updateTags(this.tags); }
		catch {}
	}

	async use(client) {
		this.keyPrefix = `t${client.players.self.team}s${client.players.self.slot}\t`;
		client.messages.on('message', (_, nodes) => this.chat.push(nodes.map(node => `<span style="${css(style(node, this))}">${xmlEsc(node.text)}</span>`).join('')));
		client.messages.on('disconnected', (_, player) => this.online[player.slot] = false);
		client.messages.on('connected', (_, player, tags) => ['TextOnly', 'Tracker', 'HintGame'].some(tag => tags.includes(tag)) || (this.online[player.slot] = true));
		client.messages.on('itemSent', (_, item) => this.online[item.sender.slot] = true);

		const slotId = 0|await client.storage.prepare(this.keyPrefix, -~(2e9*Math.random())).commit(true);
		if (!slotId || (this.#id && this.#id !== slotId)) {
			this.online = {};
			client.socket.disconnect();
			return;
		}
		this.#id = slotId;

		if (!this.client) {
			const save = await Tauri.storage.getItem(this.#saveKey = `archipelago-${slotId}-${client.room.seedName}`)
			if (save) {
				this.#newFeats |= BigInt('0x' + save.ft);
				this.#checking.push(...save.chk);
			}
			if (this.slotData.boss.prq) {
				client.storage.fetch(this.keyPrefix + 'c').then(gameCrystals => 'number' === typeof gameCrystals && (this.#gameCrystals = gameCrystals));
				for (let i = 0; i < 5; i++) {
					this.#toScout.push((2 << 16) | i, (3 << 16) | i, (7 << 16) | i);
				}
			}
		
			if (this.slotData.br) {
				randomiseBGs(this.slotData.br, this.slotData.br & 1);
			}

			client.storage.fetch('_read_race_mode').then(race => this.notRace = !race);

			this.client = client;
			this.link = {
				death: new Link(this.keyPrefix, 'death', 'DeathLink', _ => this.incomingDeath = true),
				dmg: new Link(this.keyPrefix, 'damage', 'SharedDamage', ({damage_points}) => {
					const player = NNM.getPlayer();
					if (player && !isNaN(damage_points)) {
						this.#receivedDamageLinkPoints += Math.min(damage_points, 120);
						let d = 0;
						while (this.#receivedDamageLinkPoints >= 160 / player.maxHealth) {
							this.#receivedDamageLinkPoints -= 160 / player.maxHealth;
							d++;
						}
						if (d) {
							const oldDamage = player.damage, oldSliding = player.isSliding, vel = this.link.kb.tag ? player.vel.value() : player.vel;
							player.damage = d;
							player.isSliding = false;
							this.incomingDamage = true;
							player.takeHit(NNM.game, player);
							player.damage = oldDamage;
							player.vel = vel;
							player.isSliding = oldSliding;
							this.incomingDamage = false;
						}
					}
				}),
				kb: new Link(this.keyPrefix, 'knockback', 'KnockbackLink', ({value}) => {
					const player = NNM.getPlayer();
					if (player?.playerControl && value && !isNaN(value.x) && !isNaN(value.y)) {
						player.vel.x = Math.min(15, Math.max(-15, player.vel.x + value.x / 3));
						player.vel.y = Math.min(31, Math.max(-31, player.vel.y + value.y / 3));
					}
				}),
				trap: new Link(this.keyPrefix, 'trap', 'TrapLink', ({trap_name, fnnq_enemy}) => {
					if (+fnnq_enemy && fnnq_enemy >= 0 && fnnq_enemy < 10) this.#handleItem((19 << 8) | fnnq_enemy);
					else if (trap_name === 'Summon Trap') this.#handleItem((19 << 8) | (random() * 10));
					else if (trap_name === 'Nousakumo') this.#handleItem((19 << 8) | 3);
					else if (trap_name === 'Ghost') this.#handleItem((19 << 8) | 2);
					else if (trap_name === 'Tarr Trap') this.#handleItem((19 << 8) | 9);
					else if (trap_name === "Fishin' Boo Trap") this.#handleItem((19 << 8) | 5);
					else if (trap_name === 'Invert Colors Trap' && !this.slotData.br) this.#handleItem(14 << 8);
				}),
				tag: new Link(this.keyPrefix, 'tag', 'TagLink', ({character}) =>
					NNM.game.currentQuest !== 'nuinui' ||
					this.nnqChars !== 3 ||
					(NNM.game.mode === 'flare' && character === 'Shiranui Flare') ||
					(NNM.game.mode === 'noel' && character === 'Shirogane Noel') ||
						NNM.game.swapPlayer(this))
			};

			this.link.dmg.name = 'DamageLink';
		}

		this.client = client;
		this.#reconnectTime = 1;
		this.reconnecting = false;

		client.socket.on('bounced', packet => Object.values(this.link).forEach(l => l.take(packet)));

		this.#goal = BigInt('0x' + this.slotData.goal);
		if ((this.#goal & this.feats) === this.#goal) {
			client.goal();
		}

		this.#coinsByQuantity = client.room.allLocations.includes((9 << 16) + 8 + 3);

		client.storage.prepare(this.keyPrefix + 'h', 0).max(this.#helpsSpent).commit(true).then(spent => 'number' === typeof spent && (this.#helpsSpent = spent));
		client.storage.prepare(this.keyPrefix + 'g', 0).max(this.coinsSpent).commit(true).then(spent => 'number' === typeof spent && (this.coinsSpent = spent));
		
		let packet = JSON.stringify([{
			cmd: 'Set',
			default: 0,
			key: this.keyPrefix + 'f',
			want_reply: true,
			operations: [],
			BigInt: true
		}]);
		if (this.feats) packet = packet.replace('[]', `[{"operation":"or","value":${this.feats}}]`);
		client.socket.ws.send(packet);
		client.socket.wait('setReply', p => p.BigInt).then(([p]) => {
			if (p.value) {
				this.feats |= BigInt(p.value);
				for (let i = 1, f = 1n << BigInt(Feat.MMQ_COIN); i < 29; i++, f *= 8n) {
					if (this.feats & f) {
						this.setSaveField('maiden', `stage-${Object.keys(NNM.game.quests.maiden.stages)[i]}-stars`);
					}
				}
			}
		});

		client.room.on('locationsChecked', (locations) => this.#checking = this.#checking.filter(l => !locations.includes(l)));
		const toCheck = this.#checking;
		this.#checking = [];
		for (const loc of toCheck)
			this.check(loc, true);

		client.messages.on('goaled', (_, player) => {
			if (player.slot === this.client.players.self.slot && player.team === this.client.players.self.team) {
				this.#goalVerified = true;
				this.save();
			}
		});

		this.#toScout.push(...Object.keys(this.scouts).filter(loc => this.scouts[loc] === null).map(x=>+x));
	}

	#checkGun() {
		if (!this.saves.nuinui['item-gun']) {
			this.setSaveField('nuinui', 'item-gun', !!(this.#flareWeapons && (this.gotGunPickup || (this.feats & 49279n) || this.nnqChars === 3 || this.availableLevelCount > 1 || NNM.game.currentStage !== 'falls')));
			if (NNM.game.mode === 'flare') {
				const player = NNM.getPlayer();
				player.hasBow = true;
				player.weapon = 'gun';
			}
		}
	}

	update() {
		this.hitBy = this.deathCause = null;
		if (!NNM.game.bgm) this.bgmId = null;

		if (!this.client) return;
		
		if (!this.client.authenticated && !this.reconnecting) {
			this.online = {};
			this.reconnecting = true;
			setTimeout(this.reconnect, this.#reconnectTime, this);
			this.#reconnectTime = Math.min(180000, Math.max(5000, this.#reconnectTime * 2));
		}

		if (this.client.items.count > this.#itemsHandled) {
			const items = this.client.items.received;
			for (let i = this.#itemsHandled; i < items.length; i++) {
				const item = items[i];
				this.#handleItem(item);
			}
			this.#itemsHandled = items.length;
		}

		if (this.#toScout.length) {
			const toScout = this.#toScout.filter(loc => this.client.room.allLocations.includes(loc));
			this.#toScout = [];
			if (toScout.length) {
				for (const loc of toScout)
					this.scouts[loc] = null;
				try {
					this.client.scout(toScout).then(data => data.forEach(item => this.scouts[item.locationId] = item));
				} catch {}
			}
		}

		if (!this.#setInitialTags && !Object.values(this.link).some(l => !l.ready)) {
			this.#setInitialTags = true;
			this.updateTags();
		}

		if (this.#pendingCausedEnemies.length) {
			for (const enemy of this.#pendingCausedEnemies) {
				enemy.pos = CollisionBox.center(enemy.archipelagoCause).sub(enemy.size.times(.5));
				let xc = enemy.pos.x, xl = enemy.archipelagoCause.pos.x + enemy.archipelagoCause.size.x - enemy.size.x, col = NNM.game.scene.collisions, flag;
				while (1) {
					for (const x of [xc, enemy.archipelagoCause.pos.x, xl]) {
						enemy.pos.x = x;
						if (!CollisionBox.intersectCollisions(enemy, col).length) {
							NNM.game.scene.actors.push(enemy);
							this.#particleBurst(enemy);
							flag = true;
							break;
						}
					}
					if (flag) break;
					enemy.pos.y += enemy.archipelagoCause.dir ? 8 : -8;
				}
			} 
			this.#pendingCausedEnemies = [];
		}

		const player = NNM.getPlayer();
		
		if (!NNM.game.menu && ((player?.playerControl && !NNM.game.scene.bossKillEffect) || (((this.#forcePopup && !--this.#forcePopup) || NNM.game.scene.events.some(event => event.archipelagoAllowPopup)) && this.pendingPopUp))) {
			if (this.pendingPopUp) {
				NNM.game.menu = this.pendingPopUp;
				this.pendingPopUp = null;
			} else if (this.incomingDeath) {
				if (NNM.game.scene.dieTransition)
					this.incomingDeath = false;
				else
					player.die(NNM.game);
			}
		} else if (this.pendingPopUp instanceof PopUpMenu && (((NNM.game.menu instanceof QuestMenu || NNM.game.menu instanceof StageSelect || NNM.game.menu instanceof MarineStageSelect) && NNM.game.menu.frameCount > 250) || NNM.game.menu instanceof Item)) {
			let pm = this.pendingPopUp;
			while (pm.previousMenu instanceof PopUpMenu) pm = pm.previousMenu;
			if (!pm.previousMenu) {
				const om = NNM.game.menu;
				if (om instanceof StageSelect) {
					pm.previousMenu = new StageSelect(NNM.game, om.previousMenu);
					pm.previousMenu.cursorPos = om.cursorPos;
					pm.previousMenu.frameCount = om.frameCount;
					pm.previousMenu.progress = om.progress;
					const stage = om.stages[om.stageIndex].index;
					for (const i in pm.previousMenu.stages)
						if (pm.previousMenu.stages[i].index === stage)
							pm.previousMenu.stageIndex = +i;
				} else {
					pm.previousMenu = om;
				}
				pm.previousMenu.aBuffer = true;
				NNM.game.menu = this.pendingPopUp;
				pm = this.pendingPopUp;
				while (pm instanceof PopUpMenu) {
					pm.draw = function(game) {
						om.draw(game);
						const cx = game.ctx3;
						cx.save();
						this.drawBackground(game, cx);
						this.drawOptions(game, cx);
						cx.restore();
					};
					pm = pm.previousMenu;
				}
				this.pendingPopUp = null;
			}
		}
		
		if (!player) return;

		if (player.isGrounded) this.watamelon = this.#preAirconVelocity.y = 0;
		
		if (!NNM.game.scene.actors.some(a => a.constructor === Aircon && player.checkHit(NNM.game, a) && (this.#inAircon = a.dir ? 'y' : 'x'))) {
			if (this.#inAircon) {
				this.deathCause = ' was blown';
				const dv = player.vel.sub(this.#preAirconVelocity);
				dv[this.#inAircon] = 0;
				this.knockback(dv);
			}
			this.#inAircon = false;
			this.#preAirconVelocity.x = player.vel.x;
			this.#preAirconVelocity.y = player.vel.y;
		}

		if (this.incomingDeath && NNM.game.scene.events.some(e => e.hilo))
			player.playerControl = true;

		if (!NNM.game.menu && this.bufferedHearts > 0) {
			this.bufferedHearts--;
			const heart = new Heart(player.pos.plus({ x: 4, y: -16 }));
			NNM.game.scene.actors.push(heart);
			if (CollisionBox.intersectCollisions(heart, NNM.game.scene.collisions).length) {
				heart.pos = CollisionBox.center(player);
			} else {
				const old = heart.update;
				heart.update = game => old(game, heart.pos.x = NNM.getPlayer().pos.x + 4);
			}	
		}

		if (!NNM.game.menu && player.playerControl && this.#pendingEnemies.length) {
			const enemy = this.#pendingEnemies.at(-1), d = player.dir ^ (random() < .8), col = NNM.game.scene.collisions;
			const land = enemy instanceof Nousakumo || enemy instanceof Mikobell || enemy instanceof Bibi;
			enemy.pos = player.pos.plus({ x: (random() * 72 + 16) * (d ? -1 : 1) + (d ? -enemy.size.x : 16), y: -enemy.size.y });
			if (CollisionBox.includedIn(enemy, NNM.game.scene.view) && !CollisionBox.intersectCollisions(enemy, col).length && !(land && player.jetski)) {
				NNM.game.scene.actors.push(enemy);
				this.#pendingEnemies.pop();
				do enemy.pos.y -= 8;
				while (CollisionBox.intersects(enemy, NNM.game.scene.view) && !CollisionBox.intersectCollisions(enemy, col).length && (enemy.pos.y > player.pos.y - 64 || land));
				enemy.pos.y += 8;
				this.#particleBurst(enemy);
			}
		}

		if (this.#newFeats) {
			this.#newFeats &= ~this.feats;
			this.feats |= this.#newFeats;
			if ((this.#goal & this.feats) === this.#goal) {
				try { this.client.goal(); }
				catch {}
			}
			if (this.#newFeats) {
				let packet = JSON.stringify([{
					cmd: 'Set',
					default: 0,
					key: this.keyPrefix + 'f',
					want_reply: false,
					operations: []
				}]);
				packet = packet.replace('[]', `[{"operation":"or","value":${this.#newFeats}}]`);
				try { this.client.socket.ws.send(packet); }
				catch {}
				this.#newFeats = 0n;
			}
		}

		if (this.#crystalsToSend && !this.reconnecting && (this.#crystalSendTime < performance.now() || NNM.game.menu)) {
			try { this.client.storage.prepare(this.keyPrefix + 'c', 0).add(this.#crystalsToSend).commit(); }
			catch {}
			this.#crystalsToSend = 0;
		}

		if (player instanceof PekoraPlayer) {
			player.crystalCount = Math.max(0, Math.min(999, this.#itemCrystals + this.#gameCrystals));
			player.bombCount = this.#bombs;
			if (
				!this.slotData.oob &&
				NNM.game.scene.frameCount > 5 &&
				(player.pos.x < NNM.game.scene.currentSection.pos.x - 96 || player.pos.x > NNM.game.scene.currentSection.pos.x + NNM.game.scene.currentSection.size.x + 64) &&
				(NNM.game.currentStage !== 'yamato' || player.pos.y < -16)
			)
				this.incomingDeath = true;
		}

		if (this.#overheadTextPopupDelay)
			this.#overheadTextPopupDelay--;
		else if (!NNM.game.menu && !this.incomingDeath && !NNM.game.scene.dieTransition) {
			if (this.#dueCrystalPopup && !NNM.game.menu) {
				const particle = new TextParticle(NNM.getPlayer().pos.plus({ x: 8, y: -10 }), ['    +' + this.#dueCrystalPopup], 'center', -0.12);
				const label = particle.labels[0];
				const old = label.draw_en.bind(label);
				label.draw_en = (game, cx) => old(game, cx, cx.drawImage(NNM.game.assets.images.sp_gem, 0, 4, 16, 8, 0, -1, 16, 8));
				NNM.game.scene.particles.pool.push(particle);
				NNM.game.playSound('cling2');
				this.#dueCrystalPopup = 0;
				this.#overheadTextPopupDelay = 60;
			} else if (this.#dueCoinPopup && !NNM.game.menu) {
				NNM.game.scene.particles.pool.push(new TextParticle(NNM.getPlayer().pos.plus({ x: 8, y: -10 }), ['$+' + this.#dueCoinPopup], 'center', -0.12));
				NNM.game.playSound('cling2');
				this.#dueCoinPopup = 0;
				this.#overheadTextPopupDelay = 60;
			}
		}
	}

	#particleBurst(a) {
		if (a.pos.y > NNM.game.scene.view.pos.y)
		for (let i = 0; i < 8; i++) {
			const clr = (random() * 6) << 3, t = random() * 6.28, v = random() / 3 + 0.4, s = random() * 0.4 + 0.8;
			NNM.game.scene.particles.pool.push(new Particle({
				zIndex: 0,
				lifespan: 30 + (0|(random() * 16)),
				pos: new Vector2(a.pos.x + (1 + s * Math.sin(t)) * a.size.x / 2, a.pos.y + (1 + s * Math.cos(t)) * a.size.y / 2),
				vel: new Vector2(Math.sin(t) * v, Math.cos(t) * v),
				draw: function(cx, assets) {
					cx.drawImage(assets.images.NNM_Archipelago_circles, (this.life * 4 / this.lifespan) << 3, clr, 8, 8, Math.round(this.pos.x) - 4, Math.round(this.pos.y) - 4, 8, 8);
				}
			}));
		}
	}

	setSaveField(quest, field, value=true) {
		this.saves[quest][field] = value;
		if (NNM.game.currentQuest === quest) NNM.game.saveData.data[field] = value;
	}

	#unlockLevel(quest, level) {
		this.availableLevels[quest].add(level);
		this.setSaveField(quest, 'stage-' + level);
	}

	#handleItem(item) {
		if ('number' === typeof item) item = {sender: {}, receiver: {}, id: item, xt: true};
		let msg, sub_id = item.id & 255, local = item.sender.slot === item.receiver.slot, player = NNM.getPlayer(), inGame = NNM.game.menu?.constructor !== this.#connectMenu;
		if (local && this.localIgnoreLocations.includes(item.locationId))
			return;
		local |= !item.sender.slot;
		switch (item.id >> 8) {
			case 0:
				this.#itemCrystals += sub_id;
				if (!this.noPopup && !local)
					this.#dueCrystalPopup += sub_id;
			break;

			case 1:
				sub_id &= 63;
				const level = Object.keys(NNM.game.quests.nuinui.stages)[sub_id];
				if (!level) break;
				if ((item.id & 64) && this.slotData.boss.nnq) {
					this.#unlockLevel('nuinui', this.latestNNQLevel = level);
					if (this.popupFlag = !this.slotData.nnq_li && item.locationId > 9) break;
				}
				if ((item.id & 128) && sub_id < 6 && this.slotData.boss.prq) this.#unlockLevel('random', level);
				const level_name = NNM.game.assets.locales[NNM.game.lang]['stage_' + level].replace(/[-－]/gu, '').trim();
				msg = [loc(Object.keys(this.slotData.boss).length < 2 ? 'archipelago_stage_noq' : (item.id & 64) ? 'archipelago_stage_nnq' : 'archipelago_stage_prq', level_name)];
				if (!local)
					msg.push(loc('archipelago_source', item.sender.name));
				this.popup(new PopUpMenu(NNM.game, null, msg, 'stage', sub_id));
			break;

			case 2:
				this.#unlockLevel('maiden', Object.keys(NNM.game.quests.maiden.stages)[sub_id]);
				if (this.progressiveLevels[1] === 1)
					for (const key in NNM.game.quests.maiden.stages)
						if (!['boat-0', 'holo_hq-1'].includes(key))
							this.setSaveField('maiden', 'stage-' + key);
				msg = [loc(Object.keys(this.slotData.boss).length < 2 ? 'archipelago_stage_noq_mmq' : 'archipelago_stage_mmq', `${sub_id}`.padStart(2, 0))];
				if (!local && !item.essence)
					msg.push(loc('archipelago_source', item.sender.name));
				this.popup(new PopUpMenu(NNM.game, null, msg, 'archipelago', item.essence ? getIcon(9 << 8) : [NNM.game.assets.images.sp_marine_anchor, [0, 0, 20, 20]]));
			break;

			case 3:
				if (sub_id > 1) {
					this.noelCanCharge = true;
					if (player) player.chargeShot = true;
					msg = ['archipelago_noel_charge'];
					if (!local)
						msg.push(loc('archipelago_source', item.sender.name));
					this.popup(new PopUpMenu(NNM.game, null, msg, 'item', 3));
				} else {
					if (!this.nnqChars) {
						this.setSaveField('nuinui', 'current-mode', sub_id ? 'noel' : 'flare');
					} else if (sub_id === 1 && (this.nnqChars & 2)) {
						this.#handleItem({id: item.id | 2, sender: item.sender, receiver: item.receiver, locationId: item.locationId});
						break;
					}
					this.nnqChars |= 1 << sub_id;
					if (this.nnqChars === 3) {
						this.setSaveField('nuinui', 'item-noel');
						this.popup(new PopUpMenu(NNM.game, null, [sub_id ? 'castle_2' : 'archipelago_flare', local ? 'castle_3' : loc('archipelago_source', item.sender.name)], 'item', sub_id * 3));
					}
					this.#checkGun();
				}
			break;

			case 4:
				this.setSaveField('nuinui', 'item-' + ['fire', 'rocket', 'petal', 'sword', 'shield', 'dual'][sub_id]);
				this.#flareWeapons++;
				if (!this.firstWeapon) this.firstWeapon = item;
				if (NNM.game.mode === 'flare' && player) {
					const shot = player.chargeTypeList[player.chargeType];
					player.chargeTypeList = Object.keys(player.chargeTypeData).filter(shot => this.saves.nuinui['item-' + shot]);
					if (shot) player.chargeType = player.chargeTypeList.indexOf(shot);
				}
				this.#checkGun();
				msg = [sub_id === 1 ? 'falls_10' : 'archipelago_shot_' + sub_id];
				if (!local)
					msg.push(loc('archipelago_source', item.sender.name));
				this.popup(new PopUpMenu(NNM.game, null, msg, 'archipelago', getIcon(item.id)));
			break;

			case 5:
				this.setSaveField('nuinui', 'key-' + sub_id);
				if (NNM.game.scene.bossOrder && NNM.game.scene.bossOrder[NNM.game.scene.keyId] === sub_id && NNM.game.scene.events.length)
					NNM.game.scene.events[0].key = true;
				msg = ['archipelago_key'];
				if (!local)
					msg.push(loc('archipelago_source', item.sender.name));
				this.popup(new PopUpMenu(NNM.game, null, msg, 'archipelago', getIcon(item.id)));
			break;

			case 6:
				this.setSaveField('nuinui', 'item-' + ['clock', 'jump', '', 'boots'][sub_id - 1]);
				if (NNM.game.currentQuest === 'nuinui' && player && (sub_id === 4 || NNM.game.mode === 'flare'))
					player[['item', 'doubleJump', '', 'canWallJump'][sub_id - 1]] = true;
				this.popup(new PopUpMenu(NNM.game, null, [['casino_7', 'yamato_8', '', 'heaven_0'][sub_id - 1], local ? ['casino_70', 'yamato_9', '', 'heaven_1'][sub_id - 1] : loc('archipelago_source', item.sender.name)], 'item', sub_id));
			break;

			case 7:
				this.setSaveField('nuinui', 'emblem-' + sub_id);
				if (local || (this.slotData.c & 1)) {
					msg = ['archipelago_emblem_' + sub_id];
					if (!local)
						msg.push(loc('archipelago_source', item.sender.name));
					this.popup(new PopUpMenu(NNM.game, null, msg, 'archipelago', getIcon(item.id)));
				}
			break;

			case 8:
				this.setSaveField('random', 'crystal-' + Object.keys(NNM.game.quests.random.stages)[sub_id]);
				if (!(this.#goal & (1n << BigInt(Feat.PRQ_LEVEL_CLEAR)))) {
					this.#bigCrystals |= 1 << sub_id;
					if (this.#bigCrystals === 30)
						this.#unlockLevel('random', 'holo_hq');
					msg = ['archipelago_big_crystal'];
					if (!local)
						msg.push(loc('archipelago_source', item.sender.name));
					this.popup(new PopUpMenu(NNM.game, null, msg, 'archipelago', getIcon(item.id)));
				}
			break;

			case 9:
				if (++this.#essence === 13)
					this.#handleItem({id: (2 << 8) | 28, sender: item.sender, receiver: item.receiver, locationId: item.locationId, essence: true});
			break;

			case 10:
				this.coins++;
				if (!local && !this.noPopup)
					this.#dueCoinPopup++;
			break;

			case 11:
				this.popupFlag = true;
				const koyosort = NNM.game.scene.events.find(e => e.koyori && e.errors && !('result' in e));
				if (koyosort) {
					koyosort.errors--;
					if (!NNM.game.menu) NNM.game.playSound('question');
				} else {
					this.bufferedHearts++;
				}
			break;

			case 12:
				this.#helps++;
				if (local && !this.popupFlag)
					this.popup(new PopUpMenu(NNM.game, null, ['archipelago_gsh'], 'archipelago', getIcon(item.id)));
			break;

			case 14:
				this.palette ^= (this.popupFlag = true);
				if (inGame && !item.xt) this.link.trap.send({trap_name: 'Invert Colors Trap'});
				if (inGame && !NNM.game.scene.altColorLocked && !NNM.game.menu) {
					NNM.game.playSound('no_damage');
					NNM.game.scene.shakeBuffer = 12;
					if (!this.slotData.ps) NNM.game.config.setItem('altColor', !NNM.game.config.getItem('altColor'))
				}
			break;

			case 15:
				const newLevelItem = this.progressiveLevels[sub_id]++ | (sub_id ? 2 << 8 : ((128 * !this.slotData.boss.prq) | ((1 << 8) | 64)));
				this.#handleItem({id: newLevelItem, sender: item.sender, receiver: item.receiver, locationId: item.locationId});
			break;

			case 16:
				this.casinoKey = 0;
				msg = ['archipelago_key'];
				if (!local)
					msg.push(loc('archipelago_source', item.sender.name));
				this.popup(new PopUpMenu(NNM.game, null, msg, 'archipelago', getIcon(item.id)));
			break;

			case 17:
				this.#bombs++;
				msg = ['archipelago_bomb'];
				if (!local)
					msg.push(loc('archipelago_source', item.sender.name));
				this.popup(new PopUpMenu(NNM.game, null, msg, 'archipelago', getIcon(item.id)));
			break;

			case 18:
				this.#flareWeapons++;
				this.hasGun = true;
				if (!this.firstWeapon) this.firstWeapon = item;
				this.#checkGun();
				this.popup(new PopUpMenu(NNM.game, null, ['falls_5', local ? 'falls_50' : loc('archipelago_source', item.sender.name)], 'item', 0));
			break;

			case 19:
				this.popupFlag = true;
				if (inGame) {
					if (!item.xt) this.link.trap.send({trap_name: sub_id === 2 ? 'Ghost' : 'Summon Trap', fnnq_enemy: sub_id});
					if (player) {
						const enemy = this.createTrapEnemy(sub_id);
						if (sub_id === 5) {
							enemy.pos = new Vector2(NNM.game.scene.view.pos.x + 360, Math.min(player.pos.y - 32, NNM.game.scene.view.pos.y + random() * 48));
							enemy.isPersistent = true;
							const oldUpdate = enemy.update;
							enemy.update = game => oldUpdate(game, enemy.pos.y += enemy.pos.y < NNM.game.scene.view.pos.y - 8 ? 1 : enemy.pos.y > NNM.game.scene.view.pos.y + 64 ? -1 : 0);
							NNM.game.scene.actors.push(enemy);
						} else if (this.causeActor instanceof CrystalSource || this.causeActor instanceof Box) {
							enemy.archipelagoCause = this.causeActor;
							if (!this.causeActor.dir) enemy.archipelagoPointUp();
							this.#pendingCausedEnemies.push(enemy);
						} else this.#pendingEnemies.push(enemy);
					}
				}
			break;
		}
	}

	createTrapEnemy(sub_id) {
		const enemy = new([Nousabot, DokuroEnemy, Spirit, Nousakumo, Mikobell, Oni, Fairy, Fairy, Gawr, Bibi][sub_id])(Vector2.zero, sub_id < 7);
		if (!sub_id) {
			const oldUpdate = enemy.update;
			enemy.update = game => {
				const mode = game.mode;
				game.mode = '';
				oldUpdate(game);
				game.mode = mode;
			};
		} else if (sub_id === 9) {
			enemy._health = enemy.maxHealth = enemy.canDie = 4;
		}
		enemy.archipelagoPointUp = _ => enemy.frameCount = 780 * ([1, 1, 2][sub_id] || 0);
		return enemy;
	}

	get availableLevelCount() {
		return this.availableLevels.nuinui.size + this.availableLevels.random.size + this.availableLevels.maiden.size;
	}

	get onlyNoel() {
		return !this.saves.nuinui['item-noel'] && this.saves.nuinui['current-mode'] === 'noel';
	}

	selectQuest(prevMenu) {
		NNM.game.menu = new APQuestMenu(NNM.game, prevMenu);
		if (NNM.game.menu.quests.length === 1) {
			NNM.game.setQuest(NNM.game.menu.quests[0].id);
			NNM.game.scene.update(NNM.game);
			this.selectLevel(prevMenu);
		}
	}

	selectLevel(prevMenu) {
		NNM.game.menu = new (NNM.game.currentQuest === 'maiden' ? MarineStageSelect : StageSelect)(NNM.game, prevMenu);
	}

	checked(loc) {
		return this.#checking.includes(loc) || this.client.room.checkedLocations.includes(loc);
	}

	checkAvailable(loc) {
		return !this.#checking.includes(loc) && this.client.room.missingLocations.includes(loc);
	}

	check(l, noPopup) {
		if (l === 3) {
			this.feat(Feat.NNQ_LEVEL_CLEAR + 4);
		} else if (l === 4) {
			this.feat(Feat.NNQ_LEVEL_CLEAR + 4);
			this.feat(Feat.NNQ_GOOD_END);
		} else if ((l >> 16) === 1) {
			this.feat(Feat.NNQ_LEVEL_CLEAR + (l & 7));
		} else if ((l >> 16) === 2) {
			this.feat(Feat.PRQ_LEVEL_CLEAR + (l & 7));
		}


		if (l && !this.checked(l)) {
			this.#checking.push(l);
			const scout = this.getScout(l);
			if (!noPopup && scout && !scout.local) {
				this.popup(new PopUpMenu(NNM.game, null, [loc('archipelago_send_nonlocal', scout.name), loc('archipelago_send_nonlocal_2', scout.target)], 'archipelago', [NNM.game.assets.images.NNM_Archipelago_logo2]));
			}
			if (scout?.local) {
				this.popupFlag = noPopup;
				this.#handleItem(this.scouts[l]);
				this.localIgnoreLocations.push(l);
				if (!this.popupFlag) {
					let name = scout.name;
					if (NNM.game.lang === 'en') {
						if (scout.id === (9 << 8))
							name = 'some idol essence';
						else if (!+name[0])
							name = 'a ' + name;
					}
					this.popup(new PopUpMenu(NNM.game, null, [loc('archipelago_send_local', name)], 'archipelago', getIcon(scout.id)));
				}
			}

			if (this.reconnecting) this.save();

			if (noPopup === 'text' && scout && !this.pendingPopUp) {
				if (!(scout.local && [0, 10, 11, 14, 19].includes(scout.id >> 8)))
					itemTextParticle(NNM.getPlayer(), l);
				else if (scout.local && scout.id < 256) {
					this.#dueCrystalPopup += scout.id;
					this.#overheadTextPopupDelay = 0;
				} else if (scout.local && scout.id === (10 << 8)) {
					this.#dueCoinPopup++;
					this.#overheadTextPopupDelay = 0;
				}
			}

			try {
				this.client.check(l);
			} catch {}
		}
		
		this.causeActor = null;
	}

	achieve(id) {
		const loc = {
			'1': 42,
			'2': 34,
			'3': 36,
			'14': 43,
			'16': 53,
			'20': 54,
			'21': 39,
			'22': 44,
			'25': 46,
		}[id];
		if (loc) this.check(loc, loc === 39 && 'text');
		if (id == 2) this.#forcePopup = 2;
	}

	scout(loc) {
		if (this.scouts[loc] === undefined && !this.#toScout.includes(loc) && this.client.room.allLocations.includes(loc))
			this.#toScout.push(loc);
	}

	getScout(loc) {
		const scout = this.scouts[loc];
		if (!scout) return null;
		let name = scout.name;
		const local = scout.sender.slot === scout.receiver.slot;
		if (scout.receiver.game === 'Hollow Knight')
			name = name.replace(/_/g, ' ');
		else if (scout.receiver.game.includes('Factorio'))
			name = name.replace(/-/g, ' ');
		else if (local && (scout.id >> 8) === 1)
			name = this.slotData.boss.nnq && this.slotData.boss.prq ? (loc < (8 << 16) ? name.replace(' (', ' in ').replace(')', '') : name) : name.split(' (')[0];
		return {
			name,
			nnq: scout.receiver.game === 'FLARE NUINUI QUEST',
			local,
			target: scout.receiver.name,
			id: scout.id,
			inner: scout
		};
	}

	feat(feat, onlyIfRequired) {
		this.#newFeats |= (1n << BigInt(feat)) & (onlyIfRequired ? this.#goal : -1n);
		this.#lastFeat = NNM.game.frameCount;
	}

	save(onlyIfReconnecting) {
		if (onlyIfReconnecting && !this.reconnecting) return;
		if (!this.#goalVerified && (this.reconnecting || this.#checking.length || this.#lastFeat > NNM.game.frameCount - 2e3)) {
			Tauri.storage.setItem(this.#saveKey, {
				chk: this.#checking,
				ft: (this.feats | this.#newFeats).toString(16),
				t: Date.now()
			});
		} else {
			Tauri.storage.removeItem(this.#saveKey);
		}
	}

	disconnect() {
		this.save();
		self.archipelagoState = null;
		this.client.socket.disconnect();
	}

	textParticle(x, y, text, align, yvel) {
		NNM.game.scene.particles.pool.push(new TextParticle(new Vector2(x, y), text, align, yvel));
	}

	popup(menu) {
		this.popupFlag = true;
		if (!this.noPopup) {
			if (this.pendingPopUp) {
				let p = this.pendingPopUp;
				while (p.previousMenu) p = p.previousMenu;
				p.previousMenu = menu;
			} else {
				if (menu instanceof PopUpMenu && NNM.game.menu instanceof PopUpMenu) {
					let p = NNM.game.menu;
					while (p.previousMenu && p instanceof PopUpMenu) p = p.previousMenu;
					if (p instanceof PopUpMenu) {
						p.previousMenu = menu;
						return;
					}
				}
				this.pendingPopUp = menu;
			}
		}
	}

	giftText(loc) {
		const item = this.scouts[loc];
		if (item) {
			if (item.sender.slot === item.receiver.slot) {
				if (!item.progression && loc === 2)
					return 'we found this!';
			} else if (item.progression)
				return item.receiver.name + ' is going to need this!';
			else if (item.useful) 
				return item.receiver.name + ' is going to want this!';
			else
				return `we found something of ${item.receiver.name}'s!`;
		}
	}

	onSceneStart(scene) {
		this.latestNNQLevel = null;
		this.#receivedDamageLinkPoints = this.bufferedHearts = 0;
		this.#overheadTextPopupDelay = 60;
		if (NNM.game.currentQuest === 'nuinui') {
			this.#checkGun();
			const stageIndex = Object.keys(NNM.game.quests.nuinui.stages).indexOf(scene.labelId);
			if (stageIndex < 5) {
				const [x, y] = [[255, 55], [150, 31], [47, 14], [224, 43], [249.5, 52]][stageIndex];
				scene.actors.push(new APPickup(new Vector2(x * 16, y * 16), 10 + stageIndex));
				if (!stageIndex) {
					if (this.firstWeapon && !this.saves.nuinui['item-gun']) scene.actors.push(new FallsWeapon(new Vector2(195.5 * 16 - 2, 3.5 * 16)));
				} else if (stageIndex !== 4) {
					const [x, y] = [[4272, 80], [2710, 880], [566, 654]][stageIndex - 1];
					scene.actors.push(new APPickup(new Vector2(x, y), 30 + stageIndex));
				}
			}
			else if (stageIndex < 6) {
				const oldDraw = scene.drawBackground;
				scene.drawBackground = (game, cx) => {
					if (scene.currentSection.pos.x + scene.currentSection.pos.y === 384) cx.drawImage(game.assets.images.bg_kiara, 0, 0);
					else oldDraw(game, cx);
				};
			}
		}
		if (this.slotData.br) scene.drawBackground = drawRandomBG;
	}

	emblem(event, level) {
		if (level || event.score > 49)
			NNM.game.scene.actors.push(new HoloXDrop(event[['koyori', 'chloe', 'lui', 'iroha'][level]].pos.plus(new Vector2(-8, -8)), level + 20));
	}

	item(pos, loc) {
		NNM.game.scene.actors.push(new (loc === 'boss' ? BossDrop : (loc >> 16) === 10 ? SmallPickup : APPickup)(pos, loc));
	}

	console(menu) {
		NNM.game.menu = new ConsoleMenu(menu);
	}

	getIcon(i) {
		return getIcon(i);
	}

	damage(qty, player) {
		if (qty && !this.incomingDamage) {
			const send = ((this.#damageLinkOutputBuffer += qty * 480 / player.maxHealth) / 3) | 0;
			this.link.dmg.send({damage_points: send});
			this.#damageLinkOutputBuffer -= send * 3;
		}
	}

	#getDamageCause(death) {
		let type, cause, message, name = this.client.players.self.name, player = NNM.getPlayer();
		if (this.hitBy instanceof Rock) {
			message = name + ' crashed into a rock';
		} else if (this.hitBy instanceof Spike) {
			message = name + ' was impaled on a spike';
		} else if (death && this.hitBy?.syringe) {
			message = name + ' experienced a negative side effect of The Watson Concoction';
		} else if (this.hitBy?.originActor === player && NNM.game.scene.boss instanceof Ayame) {
			message = name + "'s attack ricochetted off of Ayame's AT field and hit themselves";
		} else if (this.hitBy instanceof Bullet && (this.hitBy.pekoArrow || this.hitBy.originActor instanceof PekoraBoss)) {
			type = 'laughed at';
			cause = 'Pekora';
		} else if (this.hitBy instanceof Watamelon || (this.hitBy === player && NNM.game.scene.events.some(e => 'wHand' in e))) {
			message = 'Watame did nothing wrong';
		} else if (this.hitBy && this.hitBy !== player) {
			const causeActor = this.hitBy.originActor || this.hitBy;
			type = this.hitBy instanceof Projectile ? 'shot' :
				causeActor instanceof Casinochip ? 'run over' :
				causeActor instanceof Comet ? 'hit' :
				causeActor instanceof Tentacle ? 'tentacled' :
				causeActor instanceof DokuroHand ? 'punched' :
				causeActor instanceof CalliScythe ? 'reaped' :
				causeActor instanceof BibiFire ? 'burnt' :
				death ? 'killed' : 'hit';
			cause = {
				Nousabot: 'a Nousabot',
				Nousakumo: 'a Nousakumo',
				Robot: NNM.game.currentStage === 'yamato' ? 'a spirit piloting a mech' : 'a robot',
				RobotBoss: 'a robot',
				Casinochip: 'a casino chip',
				Mikobell: 'a Mikobell',
				Cannon: 'a cannon',
				DokuroEnemy: 'a Dokuro-kun',
				Gashadokuro: 'Dokuro',
				DokuroHand: 'Dokuro',
				Neko: 'a ghost',
				BibiFire: 'Bibi',
				CalliScythe: 'Mori',
				Calli: 'Mori',
				Scythe: 'a spinning scythe',
				MarineGhost: 'the ghost of Marine',
				LuiBird: 'a bird',
				Gawr: 'a Gawr',
				Pendulum: 'an axe',
				Axe: 'Suisei',
				Sword: 'Ayame',
				Pirate: 'a robot',
				RobotBoss: 'a robot',
				Spirit: 'a spirit',
				Miteiru: 'a Miteiru',
				Oni: 'an oni',
				Fairy: 'a smol ' + (causeActor.type ? 'Towa' : 'Kanata'),
				Fubuzilla: 'Fubura Tower',
				Laplus: 'La+',
				Dragon: 'Coco',
				DragonHand: 'Coco',
				Card: 'Polka',
				Tentacle: 'Ina',
				Demon: 'the demon lord',
				PekoMiniBoss: "Pekora's drill",
				Koyodrill: "Koyori's drill",
				KoyodrillBody: "Koyori's drill",
				Comet: 'a comet',
			}[causeActor.constructor.name] || (!(causeActor instanceof Projectile) && causeActor.constructor.name.replace(/Boss|Evil/, ''));
			if (cause === 'Object') {
				cause = null;
				type = causeActor.__archipelagoVapor && 'steamed';
			} else if (causeActor === this.hitBy && causeActor instanceof PekoMiniBoss) {
				type = 'drilled';
				cause = 'Pekora';
			} else if (causeActor === this.hitBy && (causeActor instanceof Koyodrill || causeActor instanceof KoyodrillBody)) {
				type = 'drilled';
				cause = 'Koyori';
			} else if (causeActor.__archipelagoOriginActor)
				cause = causeActor.__archipelagoOriginActor;
		} else if (this.deathCause) {
			message = name + this.deathCause;
		} else if (this.hitBy === player) {
			if (NNM.game.scene.events.some(e => e.hilo)) {
				message = name + (death ? ' lost to Chloe' : ' guessed wrong');
			} else if (NNM.game.currentStage === 'holo_hq') {
				if (this.arenaId === 16) message = name + ' fell off';
				else if (this.arenaId === 15) type = 'burnt';
				else if (this.arenaId === 13) message = name + ' stood on spikes';
			} else if (NNM.game.scene.boss instanceof Kiara) {
				type = 'burnt';
				cause = 'Kiara';
			} else {
				message = name + ' fell off';
			}
		} else if (death && CollisionBox.intersectCollisions(player, NNM.game.scene.currentSection.collisions).length) {
			message = name + (this.arenaId === 30 && NNM.game.scene.boss ? ' fell off' : ' tried to put something too solid inside of ' + player.constructor.name.replace('Player', ''));
		} else if (!this.hitBy && CollisionBox.center(player).y > NNM.game.scene.currentSection.pos.y + NNM.game.scene.currentSection.size.y) {
			message = name + ' fell off';
		}
		if (type) message = name + ' was ' + type + (cause ? ' by ' + cause : '');
		return message;
	}

	death() {
		if (this.incomingDeath || this.incomingDamage)
			this.incomingDeath = false;
		else if (this.#lastDeath < NNM.game.frameCount) {
			this.#lastDeath = NNM.game.frameCount;
			this.link.death.send({cause: this.#getDamageCause(true)});
		}
	}

	knockback(amount) {
		amount.x *= !NNM.game.scene.events.some(e => e.hilo);
		if (!this.incomingDamage && (amount.x || amount.y)) this.link.kb.send({ value: { x: Math.round(amount.x * 300) / 100, y: Math.round(amount.y * -300) / 100, z: 0 }, cause: this.#getDamageCause() || this.client.players.self.name });
	}

	diedToNoel() {
		this.check(this.end);
		this.popup(new StageSelect(NNM.game, null, this.transitionLevelNNQ));
		NNM.game.menu = self.archipelagoState.pendingPopUp;
		this.pendingPopUp = null;
	}

	get helpsAvailable() {
		return Math.max(this.#helps - this.#helpsSpent, 0);
	}

	spendHelp(q = 1) {
		if (!this.slotData.help) return;
		this.#helpsSpent += q;
		if (q > 0) NNM.game.deathCount = 3;
		try {
			this.client.storage.prepare(this.keyPrefix + 'h', 0).add(q).commit();
		} catch {}
	}
	
	spendCoin(q = 1) {
		this.coinsSpent += q;
		try {
			this.client.storage.prepare(this.keyPrefix + 'g', 0).add(q).commit();
		} catch {}
	}

	get transitionLevelNNQ() {
		return !this.slotData.nnq_li && this.latestNNQLevel;
	}

	getCrystals(qty) {
		this.#gameCrystals += qty;
		this.#crystalsToSend += qty;
		this.#crystalSendTime = performance.now() + 2e3;
	}

	getBgm(id) {
		return this.#musicMap[this.bgmId = id] || id;
	}

	getSfx(id) {
		return this.#sfxMap[id] || id;
	}

	drawCoins(cx, frame, stage, pos) {
		let feat = 1n << BigInt(Feat.MMQ_COIN + 3 * stage);
		let check = (9 << 16) + 8 + 8 * stage;
		for (let i = 0; i < 3; i++) {
			const hasFeat = this.feats & feat, hasCheck = this.checked(check);
			cx.filter = hasCheck && !hasFeat ? 'grayscale(1) brightness(1.1)' : 'none';
			cx.drawImage(NNM.game.assets.images.sp_star, ((frame / 8) & 3) * 8, 8*!hasCheck, 8, 8, pos.x + i * 8, pos.y + 19, 8, 8);
			feat *= 2n;
			check++;
			if (!i && this.#coinsByQuantity) check += 2;
		}
		return true;
	}

	checkCoins(results) {
		if (!results) return;
		this.setSaveField('maiden', `stage-${NNM.game.currentStage}-stars`);
		const stage = Object.keys(NNM.game.quests.maiden.stages).indexOf(NNM.game.currentStage);
		let feat = Feat.MMQ_COIN + 3 * stage - 3;
		let check = (9 << 16) + 8 * stage;
		let anyNew = false;
		this.noPopup = true;
		for (const coin of results.stars) {
			if (coin.value) {
				const scout = this.getScout(check);
				coin.__archipelagoLabel = new TextElem(NNM.game, [...(!scout ? 'sent check' : scout.local ? 'got ' + scout.name : `sent ${scout.name} to ${scout.target}`)], { lang: 'en' });
				anyNew |= (coin.__archipelagoNew = !this.checked(check));
				this.feat(feat);
				this.check(check);
			}
			if (this.#coinsByQuantity) {
				if (coin.value) {
					if (!(check & 7)) check += 2;
					check++;
					feat++;
				}
			} else {
				check++;
				feat++;
			}
		}
		this.noPopup = false;
		if (anyNew)
			results.__archipelagoNew = new TextElem(NNM.game, [...'new'], { lang: 'en', textAlign: 'center' });
	}

	drawCoinMessage(cx, results, i) {
		const coin = results.stars[i];
		if (!coin.__archipelagoLabel) return;
		if (!coin.__archipelagoDrawn) {
			coin.__archipelagoDrawn = true;
			NNM.game.playSound('step');
		}
		if (coin.__archipelagoNew) {
			cx.filter = 'brightness(2)';
			results.__archipelagoNew.draw(NNM.game, cx, new Vector2(320 / 4 + 12, 192 / 4 + 16));
			cx.filter = 'none';
		}
		coin.__archipelagoLabel.draw(NNM.game, cx, new Vector2(320 / 4 + 36, 192 / 4 + 16));
	}

	resetPopups() {
		this.pendingPopUp = null;
		this.bufferedHearts = this.#dueCrystalPopup = this.#dueCoinPopup = 0;
	}

	singleCachedEnText(text) {
		return text === this.#cachedText ? this.#cachedTextObject : (this.#cachedTextObject = new TextElem(NNM.game, [...(this.#cachedText = text)], { lang: 'en' }));
	}

	isStageComplete(quest, stage) {
		if (quest === 'maiden') {
			for (let i = 0, feat = 1n << BigInt(Feat.MMQ_COIN + 3 * stage); i < 3; i++, feat *= 2n)
				if (((feat & this.#goal) || !i) && !(feat & this.feats))
					return false;

			for (let i = 0; i < 5; i++)
				if (this.checkAvailable((9 << 16) | (8 * stage + i + 8)))
					return 1;

			return 2;
		}

		if (!(this.feats & BigInt(1 << ((quest === 'nuinui' ? Feat.NNQ_LEVEL_CLEAR : Feat.PRQ_LEVEL_CLEAR) + stage))))
			return false;

		if (quest === 'nuinui') {
			if (stage === 4 && (this.#goal & BigInt(1 << Feat.NNQ_GOOD_END)) && !(this.feats & BigInt(1 << Feat.NNQ_GOOD_END)))
				return false;

			const bossFeats = ([3n, 12n, 16n, 224n, 7936n, 0n, 1835008n][stage] << BigInt(Feat.NNQ_BOSS_DEFEAT)) & this.#goal;
			if ((this.feats & bossFeats) !== bossFeats)
				return false;
		}

		return true;
	}

	drawItemAvailability(game, cx, quest, stages, sky_palace) {
		if (!game.config.getItem('archipelagoTracker')) return;
		if (quest === 'maiden') {
			if (!(this.#goal & (1n << BigInt(Feat.MMQ_COIN)))) {
				cx.save();
				cx.translate(stages ? 320 - 120 - 2 : 100, 1);
				cx.fillStyle = '#222';
				cx.beginPath();
				cx.roundRect(0, 0, 120, 8, 1);
				cx.fill();
				cx.fillStyle = '#00CFFF';
				cx.fillRect(1, 1, Math.round(118 * Math.min(1, this.#essence / 13)), 3);
				cx.fillStyle = '#FFF';
				cx.fillRect(1, 2, Math.round(118 * Math.min(1, this.#essence / 13)), 1);
				cx.fillStyle = '#0077FF';
				cx.fillRect(1, 4, Math.round(118 * Math.min(1, this.#essence / 13)), 2);
				cx.fillStyle = '#3F37CF';
				cx.fillRect(1, 6, Math.round(118 * Math.min(1, this.#essence / 13)), 1);
				cx.restore();
				const text = this.singleCachedEnText(`${Math.max(0, this.coins - this.coinsSpent)}`);
				text.draw(game, cx, { x: 318 - text.width, y: stages ? 11 : 2 });
				cx.drawImage(game.assets.images.sp_star, 9, 0, 6, 8, 310 - text.width, stages ? 10 : 1, 6, 8);
			}
			if (stages) {
				let x = 160 - 16, y = 0, i = 0, ps;
				for (const stage in game.quests.maiden.stages) {
					const [section, id] = stage.split('-');
					if (+id) {
						if (ps !== section) {
							y = 0;
							x += 4;
						}
						const sc = this.isStageComplete(quest, i++);
						cx.fillStyle = sc === 2 ? '#0f0' : sc ? '#080' : this.availableLevels.maiden.has(stage) ? '#fff' : '#888';
						cx.fillRect(x, y, 3, 3);
						y += 4;
					}
					ps = section;
				}
			}
		} else {
			if (quest === 'random') {
				if (this.#goal & BigInt(1 << Feat.PRQ_LEVEL_CLEAR)) {
					if (this.casinoKey) cx.globalAlpha = .3;
					cx.drawImage(game.assets.images.NNM_Archipelago_key, 2, 2);
					cx.globalAlpha = 1;
				} else {
					for (let i = 0; i < 4; i++) {
						cx.filter = (this.#bigCrystals & (2 << i)) ? 'none' : 'grayscale(100%)';
						cx.drawImage(game.assets.images.ui_crystal, i * 24, 0, 24, 24, i * 24 - (i === 3 ? 9 : 2), -1, 24, 24);
					}
					cx.filter = !this.casinoKey ? 'none' : 'grayscale(100%)';
					cx.drawImage(game.assets.images.NNM_Archipelago_key, 86, 2);
					cx.filter = 'none';
				}

				cx.drawImage(game.assets.images.sp_gem, 0, 4, 16, 8, 320 - 38, 1, 16, 8);
				this.singleCachedEnText(`${Math.max(0, Math.min(999, this.#itemCrystals + this.#gameCrystals))}`.padStart(3,0)).draw(game, cx, { x: 320 - 20, y: 1 });
				cx.drawImage(game.assets.images.sp_bomb, 0, 0, 12, 11, 320 - 34, 10, 12, 11);
				const digit = FONT_EN[this.#bombs];
				if (digit) cx.drawImage(game.assets.images.font_en, digit.pos.x, digit.pos.y, digit.width, 8, 320 - 20, 12, digit.width, 8);
			} else {
				cx.save();
				if (sky_palace) cx.globalAlpha = .3;
				if (this.#goal & BigInt(32 << Feat.NNQ_LEVEL_CLEAR)) {
					for (let i = 0; i < 5; i++) {
						cx.filter = this.saves.nuinui['key-' + i] ? 'none' : i === 4 ? 'brightness(0.7) grayscale(1)' : 'grayscale(1)';
						cx.drawImage(game.assets.images.sp_key, i * 16, 0, 16, 16, i * 18 + 2, 1, 16, 16);
					}
					cx.translate(0, 17);
				}
				if (this.slotData.c & 1) {
					for (let i = 0; i < 6; i++) {
						cx.filter = this.saves.nuinui['item-' + ['fire', 'rocket', 'petal', 'sword', 'shield', 'dual'][i]] ? 'none' : 'grayscale(1) brightness(9) brightness(0.4)';
						cx.drawImage(game.assets.images.ui_charge_type, i * 12 + 1, 1, 10, 10, i * 10 + 2, 1, 10, 10);
					}
					for (let i = 0; i < 5; i++) {
						cx.filter = this.saves.nuinui['emblem-' + i] ? 'none' : 'grayscale(1) brightness(9) brightness(0.4)';
						cx.drawImage(getBackedHoloX(), i * 10, 0, 10, 10, i * 10 + 66, 1, 10, 10);
					}
				}
				cx.restore();
				cx.globalAlpha = this.saves.nuinui['item-boots'] ? 1 : .2;
				cx.drawImage(game.assets.images.ui_items, 80, 1, 20, 19, 320 - 20, 0, 20, 19);

				switch (this.slotData.c) {
					case 1:
						cx.globalAlpha = this.saves.nuinui['item-jump'] ? 1 : .2;
						cx.drawImage(game.assets.images.ui_items, 40, 1, 20, 19, 320 - 20 - 18, 0, 20, 19);
						cx.globalAlpha = this.saves.nuinui['item-clock'] ? 1 : .2;
						cx.drawImage(game.assets.images.ui_items, 20, 1, 20, 19, 320 - 20 - 18 * 2, 0, 20, 19);
						cx.globalAlpha = this.hasGun ? 1 : .2;
						cx.drawImage(game.assets.images.ui_items, 0, 1, 20, 19, 320 - 20 - 18 * 3, 0, 20, 19);
					break;

					case 3:
						cx.globalAlpha = this.saves.nuinui['item-jump'] ? 1 : .2;
						cx.drawImage(game.assets.images.ui_items, 40, 1, 20, 19, 320 - 20 - 18 * 2, 0, 20, 19);
						cx.globalAlpha = this.saves.nuinui['item-clock'] ? 1 : .2;
						cx.drawImage(game.assets.images.ui_items, 20, 1, 20, 19, 320 - 20 - 18 * 3, 0, 20, 19);
						cx.globalAlpha = this.hasGun ? 1 : .2;
						cx.drawImage(game.assets.images.ui_items, 0, 1, 20, 19, 320 - 20 - 18 * 4, 0, 20, 19);
						cx.globalAlpha = (this.nnqChars & 2) ? 1 : .2;
						cx.drawImage(game.assets.images.NNM_Archipelago_noel, 320 - 22, 22);
						cx.globalAlpha = (this.nnqChars & 1) ? 1 : .2;
						cx.drawImage(game.assets.images.NNM_Archipelago_flare, 320 - 44, 20);

					case 2:
						cx.globalAlpha = this.noelCanCharge ? 1 : .2;
						cx.drawImage(game.assets.images.ui_items, 60, 0, 20, 20, 320 - 40, 0, 20, 20);
					break;
				}

				cx.globalAlpha = 1;
			}

			if (stages) {
				stages = quest === 'random' ? 6 : this.slotData.boss.nnq[16] === 'None' ? 5 : this.slotData.boss.nnq[20] === 'None' ? 6 : 7;
				const stageNames = Object.keys(game.quests.nuinui.stages);
				for (let i = 0, x = 162 - stages * 6; i < stages; i++, x += 12) {
					if (this.availableLevels[quest].has(stageNames[i])) {
						cx.drawImage(game.assets.images.vfx_smoke_black, 0, 0, 8, 8, x, 2, 8, 8);
						cx.drawImage(game.assets.images.vfx_smoke_white, 16, 0, 8, 8, x, 2, 8, 8);
						if (this.isStageComplete(quest, i))
							cx.drawImage(game.assets.images.NNM_Archipelago_check, x + 1, 11);
					} else {
						cx.drawImage(game.assets.images.NNM_Archipelago_lock2, x, 2);
					}
				}
			}
		}
	}

	collectFirstWeapon() {
		this.gotGunPickup = true;
		this.#checkGun();
		this.#handleItem(this.firstWeapon);
	}
}
