<template>
  <span class="brand-mark">
    <span class="brand-symbol" aria-hidden="true">
      <span class="brand-card card-a"></span>
      <span class="brand-card card-b"></span>
      <span class="brand-card card-c">C</span>
    </span>
    <span class="brand-name">
      <span class="brand-caos">CAOS</span>
      <span class="brand-rest">EN LA MESA</span>
    </span>
  </span>
</template>

<style scoped>
.brand-mark {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  color: var(--ink);
  user-select: none;
}

.brand-symbol {
  position: relative;
  width: 34px;
  height: 30px;
  flex: 0 0 auto;
}

.brand-card {
  position: absolute;
  width: 20px;
  height: 26px;
  border-radius: 5px;
  border: 1.5px solid rgba(18, 16, 24, 0.35);
  box-sizing: border-box;
}

.card-a {
  left: 0;
  top: 4px;
  background: #2d2940;
  border-color: rgba(255, 255, 255, 0.14);
  transform: rotate(-10deg);
}

.card-b {
  left: 7px;
  top: 1px;
  background: #f3efe6;
  transform: rotate(-2deg);
}

.card-c {
  left: 14px;
  top: 0;
  background: #ffd21f;
  color: #121018;
  display: flex;
  align-items: center;
  justify-content: center;
  font-family: 'Bricolage Grotesque', sans-serif;
  font-size: 13px;
  font-weight: 800;
  line-height: 1;
  transform: rotate(7deg);
  box-shadow: 0 1px 0 rgba(18, 16, 24, 0.2);
}

.brand-name {
  display: flex;
  align-items: baseline;
  gap: 6px;
  min-width: 0;
  font-family: 'Bricolage Grotesque', sans-serif;
  font-weight: 800;
  letter-spacing: 0.01em;
  line-height: 1;
  white-space: nowrap;
}

.brand-caos {
  color: #f6f2e8;
  font-size: 1.1rem;
}

.brand-rest {
  color: #ffd21f;
  font-size: 1.1rem;
}

@media (max-width: 420px) {
  .brand-mark { gap: 8px; }
  .brand-symbol { width: 32px; height: 28px; }
  .brand-card { width: 19px; height: 24px; }
  .card-c { font-size: 12px; }
  .brand-caos, .brand-rest { font-size: 0.98rem; }
}

@media (min-width: 760px) {
  .brand-caos, .brand-rest { font-size: 1.18rem; }
}
</style>
