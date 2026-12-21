---
name: warlock-balance-sim
description: >-
  Use this skill whenever tuning spell damage, knockback physics, shrink-zone/lava
  timing, 6-round shop economy, passive items, or running Monte Carlo 4-Bot FFA
  balance simulations in Warlock Brawl.
---

# Warlock Brawl Combat Physics & Economy Simulation SOP

## 1. Core Knockback & Arena Reference

- **Arena Geometry**: Circular outer boundary `ARENA_RADIUS = 26u` with initial safe island `INITIAL_SAFE_RADIUS = 18u` (`8u`-wide outer lava sea from `t = 0s`).
- **Shrink Schedule**: `0s -> 18u (4/s)`, `15s -> 14u (4/s)`, `30s -> 8.5u (8/s)`, `40s -> 6.375u (16/s)`, `50s -> 4.78u (32/s)`, `60s+ -> continuous shrink to 0 (+1 DPS/s)`.
- **Impulse-to-Displacement Conversion** (60Hz fixed step, `KNOCKBACK_DAMPING = 0.0015`):
  - **`1.0u` displacement ≈ `6.161` knockback force** (`37 ≈ 6.0u` base Fireball, `42 ≈ 6.8u` Giant Fireball, `55.5 ≈ 9.0u` Meteor, `4.3 ≈ 0.7u` Giant Fireball absorb decay).
  - **Low-HP Knockback Amplification**: `1 + clamp(1 - hp / maxHp, 0, 1) * PHYSICS.LOW_HP_KNOCKBACK_MAX_BONUS` (currently `0.54`, i.e., `1.27×` at 50% HP, `1.54×` max).

## 2. Single Source of Truth (`MatchSimulation`)

Live gameplay (`src/main.ts`) and Monte Carlo balance simulations (`scripts/simulate_economy.ts`) both execute the **exact same headless combat engine** (`src/core/MatchSimulation.ts`).

Whenever changing any spell mechanic, damage, knockback, cooldown, item, or economy rule, update the authoritative layers in the same change:
1. `src/config/constants.ts` (numbers + `SKILL_CATALOG` summaries/badges)
2. `src/config/economy.ts` (unlock costs, upgrade scaling, items, consumables, round payouts)
3. `src/core/Physics.ts` / `src/maps/ShrinkZone.ts` / `src/core/MatchSimulation.ts` (shared live + simulation combat rules)
4. `src/render/CombatView.ts` (only if adding new visual/audio `CombatEvent` types)
5. `scripts/test_physics.ts` (unit assertions for every tuned invariant)

## 3. Low-CPU Monte Carlo Simulation Command

**CRITICAL CPU RULE**: Never peg the user's CPU at 100%. Always pass **`--workers 2`** (at most `3`); worker processes already run at `PRIORITY_BELOW_NORMAL`.

```powershell
node scripts/simulate_economy.ts 1000 --workers 2
# or for a quick 500-tournament check:
npm.cmd run sim:economy
```

(Default mode is 4-Bot FFA × 6 rounds = 6,000 rounds, taking ~70s on 2 low-priority workers. Pass `--1v1` only when explicitly requested.)

## 4. Healthy Balance Targets

- **Damage & Kill Mix (Warlock Brawl identity)**: Direct damage ~`55%–62%`, Lava/Indirect damage ~`38%–45%`, Lava death share ~`60%–72%`.
- **Skill Win Rate (4-Bot FFA, 25% baseline)**: Target `22% ~ 28%` across all 15 configurable skills.
- **Anti-Snowball Economy**: R1 winner R2–R6 single-round win rate `<= 32%`; R1 first-out (4th place) R2–R6 win rate `>= 22%` / top-2 rate `>= 46%`.

## 5. Mandatory Validation

Always run both checks from the repository root after any balance or physics edit (use `npm.cmd`, PowerShell 5.1 syntax):

```powershell
npm.cmd run build
npm.cmd run test:physics
```
