# AgingBrain Simulator v104 — Mathematical & Empirical Reference

**Source:** `AgingBrain_Simulator_v104_261115.html` (Buckner Lab, `2026-11-15`, `KEEP_V = 19`)  
**Companion Configs:** [configs/v104-baseline.json](../configs/v104-baseline.json), [configs/insights.json](../configs/insights.json)

This document records every constant, distribution, causal equation, clinical scale mapping, measurement transform, stage rule, and reality-check formula extracted from v104 so Tasks 2–5 achieve exact numerical/scientific parity without re-parsing the HTML prototype.

---

## 1. Global Constants & Anchors

| Constant | Value | Meaning |
| --- | --- | --- |
| `STUDY_YEAR` | `2026` | Default study calendar year (`p.studyYear`; allowed `[1990, 2060]`) |
| `AGE0` | `18` | Minimum adult simulation age |
| `ANCHOR` | `40` | Anchor age where baseline phenotype levels are defined |
| `AGEMAX` | `110` | Maximum simulation age (`NA = AGEMAX - AGE0 + 1 = 93` age slots `18..110`) |
| `NV` | `15` | Number of expressed phenotypes (`VARS`) |
| `NB` | `160` | Histogram bins per age in population summaries |
| `A_POS` | `20` | Amyloid PET positivity threshold (Centiloid) |
| `T_POS` | `1.30` | Tau PET positivity threshold (temporal meta-ROI SUVR) |
| `E2_FREQ` | `0.08` | Fixed APOE $\varepsilon 2$ allele frequency |
| `ETIV_REF` | `1490` | Reference head size (TIV, mL) for hippocampal scaling |
| `EDU_REF` | `13.01035` | Exact unweighted sex-averaged mean schooling years at birth year 1950 (`(eduMean(1,1950)+eduMean(0,1950))/2 = 13.010349999999999`) |
| `LIN0` | `20` | Legacy pre-v83 linear onset age fallback |
| `LM_DEM` | `80` | Lifetime-mean comparison dementia onset age |
| `TERM_K` | `3` | Weibull shape parameter for terminal phase duration |
| `TERM_G` | `0.8929795115692493` | $\Gamma(1 + 1/3)$, converts mean duration `termDur` to Weibull scale `tScl = termDur / TERM_G` |
| `JOS_SPAN` | `15` | Maintainer test span in years (tests at `0, 5, 10, 15` yrs) |
| `JOS_ERR` | `0.4` | Episodic memory test error (SD) used in Reality Checks #10, #11, #12 |
| `JOS_SID` | `1 << 24` (`16777216`) | ID stride for Josefsson stand-in early-cohort participants |
| `GOR_SPAN` | `4` | Years between visits in Gorbach hippocampus–memory check |
| `GOR_HERR` | `0.15` | Hippocampal volume error (mL) in Gorbach check |
| `EARLY` | `10` | Earliest birth-year stand-in span (`[birthMin, birthMin + 9]`) for historical checks |

### Expressed Phenotypes (`VARS`, `NV = 15`)

| Index | Key | Label | Unit | Hist `lo` | Hist `hi` | Scale |
| --- | --- | --- | --- | --- | --- | --- |
| `0` | `mmse` | MMSE | points | `0` | `30.5` | linear, integer `[0, 30]` |
| `1` | `cdr` | CDR Sum of Boxes | points | `0` | `18.2` | linear, half-points `[0, 18]` |
| `2` | `mem` | Episodic memory | SD | `-10` | `4` | linear |
| `3` | `spd` | Speed of processing | SD | `-10` | `4` | linear |
| `4` | `exe` | Executive function | SD | `-10` | `4` | linear |
| `5` | `wba` | Whole brain volume | mL | `500` | `1700` | linear |
| `6` | `tiv` | Total intracranial volume | mL | `1000` | `2100` | linear |
| `7` | `hip` | Hippocampal volume | mL | `0.5` | `12.5` | linear |
| `8` | `ctx` | Cortical thickness | mm | `1.6` | `3.6` | linear |
| `9` | `amy` | Amyloid PET | Centiloid | `-25` | `200` | linear |
| `10` | `ptau` | Plasma pTau217 | pg/mL | `ln(0.03)` | `ln(12)` | `log` |
| `11` | `tau` | Tau PET | SUVR | `0.85` | `3.6` | linear |
| `12` | `wmh` | White matter hyperintensities | mL | `ln(0.02)` | `ln(500)` | `log` |
| `13` | `mot` | Motivation | SD | `-9` | `4` | linear |
| `14` | `sem` | Semantic memory | SD | `-10` | `4` | linear |

### Rare Variants (`RV`, autosomal dominant AD, `rare = false` by default)

- Genes (`P.rv = 1, 2, 3`): `["PSEN1", "APP", "PSEN2"]`
- Carrier shares: `[0.70, 0.20, 0.10]`
- Family symptom onset age (mean $\pm$ SD): `PSEN1: 43.6 ± 7.2`, `APP: 50.4 ± 5.2`, `PSEN2: 53.7 ± 7.8`
- `lead = 25` years before family onset (`aOn = max(18, rvX - 25)` when `ad || adx`)
- `tauK` multiplier: `2.5`; `tauMax` multiplier: `1.5`
- Added yearly mortality hazard once demented: `RV.mort = 0.12`

### Source Cohort Windows (`SRC`)

```json
{
  "hrs": 2016,
  "mayo": [2008, 2017],
  "fraser": [1995, 2012],
  "lbc36": [1934, 1938],
  "life": 2023,
  "betula": 1990,
  "lifebrain": 2010
}
```

---

## 2. Cohort Curves & Interpolation (`1926–2026`)

All 10 cohort exposures are defined on 21 5-year knots `COH_YEARS = [1926, 1931, ..., 2026]` (`y0 = 1926`, `dy = 5`).  
Linear interpolation with endpoint clamping:

$$\text{curveAt}(\text{arr}, y_0, dy, b): \quad x = \text{clamp}\!\left(\frac{b - y_0}{dy},\, 0,\, n - 1\right), \; j = \min(n - 2, \lfloor x \rfloor), \; \text{val} = \text{arr}[j] + (\text{arr}[j+1] - \text{arr}[j])(x - j)$$

- **Linked to simulation:** `edu` (college attendance %, `w` and `m`, combined with fixed US Census conditional splits `EDU.baW`, `EDU.baM`, `EDU.ltW`, `EDU.ltM` and level years `[8.5, 12, 14, 16.5]`) and `ch18` (childhood mortality before age 18 in %, `w` and `m`, from Bell & Miller 2005 SSA Actuarial Study 120, Table 7).
- **Stored but unlinked in v104:** `vacc` (doses, max 60), `depression` (%), `war` (%), `smoking` (sex-specific %), `pandemic` (%), `folic` (%), `screen` (%), `ai` (%).

### Schooling Shares (`eduShares(p, female, b)`)

Let $c = \text{clamp}(\text{curveAt}(\text{eduCurve}, 1926, 5, b)/100, 0.001, 0.999)$, $ba = \text{curveAt}(\text{ba}_{W/M}, 1926, 5, b)$, $lt = \text{curveAt}(\text{lt}_{W/M}, 1926, 5, b)$:

$$\text{shares} = \big[(1 - c)\cdot lt,\; (1 - c)(1 - lt),\; c(1 - ba),\; c\cdot ba\big]$$

for levels `[<HS (8.5y), HS (12y), Some college (14y), Bachelor's+ (16.5y)]`.  
Normal cutpoints on the $\mathcal{N}(0, 1)$ propensity $S$: $t = [\Phi^{-1}(s_0),\, \Phi^{-1}(s_0 + s_1),\, \Phi^{-1}(1 - s_3)]$.

---

## 3. Derived Constants (`prep(p)`) & Baseline Determinants (`setup`)

All 217 parameters and UI bounds are stored in [configs/v104-baseline.json](../configs/v104-baseline.json) and `WORLD_PARAM_DEFS` (`packages/core/src/schema.ts`).

### 3.1 Derived Constants in `prep(p)`

- **Aging rate tables (`a = 0..111`)**:
  - $\text{accelRate}[a] = 2^{(a - 70)/\text{accel}}$
  - $cd = \text{cogDbl} > 0 ? \text{cogDbl} : \text{accel}$; $\text{cogRate}[a] = 2^{(a - 70)/cd}$
- **CDR scaling**:
  - $\text{cdrW} = \max(0.02, \text{cdrMci}) / \ln 10$
  - $\text{cdrS} = \max(0.02, \text{cdr9}) / \ln(15 / 9)$
  - $\text{cdrL} = 6 / \max(0.02, \text{cdr9})$
- **Gompertz baseline adult mortality**:
  - $\theta = \ln(2) / 7.5$
  - $\text{gomp}[a] = (\text{mort70} / 100) \cdot \exp(\theta (a - 70))$
- **Terminal decline**:
  - $\text{tShare} = \text{clamp}(\text{termShare} / 100, 0, 1)$
  - $\text{tScl} = \max(0.05, \text{termDur}) / \text{TERM\_G}$
  - $\text{tLead} = \exp(\theta \cdot \max(0, \text{termDur}))$
- **Onset hazard calibration**:
  - Amyloid: $\alpha_A = \frac{\ln 2}{\text{amyDbl}}$, $a_{\text{from}} = \text{clamp}(\text{amyFrom}, 40, 65)$, $\text{expA0} = e^{-(70 - a_{\text{from}})\alpha_A}$, $h_{70} = \frac{-\ln(1 - \min(99.9, \text{aPos70})/100)\,\alpha_A}{1 - \text{expA0}}$.
  - LATE: $\alpha_L = \frac{\ln 2}{8}$, $\text{expL0} = e^{-(85 - 40)\alpha_L}$, $h_{85} = \frac{-\ln(1 - \min(99.9, \text{late85})/100)\,\alpha_L}{1 - \text{expL0}}$.
  - Vascular risk (from age 25): $\lambda_{\text{MS}} = \frac{-\ln(1 - \min(99.9, \text{mets60})/100)}{35}$.
  - WMH lesions (from age 40): $\alpha_W = \frac{\ln 2}{\text{wmhDbl}}$, $\text{expW0} = e^{-(85 - 40)\alpha_W}$, $h_{W85} = \frac{-\ln(1 - \text{clamp}(\text{wmh85}, 0, 99.9)/100)\,\alpha_W}{1 - \text{expW0}}$.
- **Reserve & Schooling variance reconciliation**:
  - $a_C = \text{reserve} ? \text{abilityCog} : 0$, $s_C = \text{reserve} ? \text{sesCog} : 0$, $v_e = a_C^2 + s_C^2 + 2 a_C s_C r_{\text{ses,abil}}$, $\text{crNorm} = \sqrt{\max(10^{-12}, v_e)}$, $\text{sdS} = \sqrt{\max(0.05, 1 - v_e)}$.
  - $v_S = e_{A0}^2 + e_{S0}^2 + 2 e_{A0} e_{S0} r$; if $v_S > 0.95$, scale both by $\sqrt{0.95 / v_S}$ to get $e_A, e_S$; $\text{eduRes} = \sqrt{\max(0.05, 1 - (e_A^2 + e_S^2 + 2 e_A e_S r))}$.
  - $\text{eduB} = \text{edu} ? \text{eduCog} : 0$. At 1950 baseline: $\gamma = (\gamma_F + \gamma_M)/2$, $v_Y = (v_{YF} + v_{YM})/2$ where $\gamma = \sum_{l=0}^3 y_l (\phi(t_{l-1}) - \phi(t_l))$ ($\phi(-\infty)=\phi(+\infty)=0$).
  - Direct (non-schooling) weights: $a_{Cd} = a_C > 0 ? a_C - \text{eduB}\cdot\gamma\cdot e_A : 0$, $s_{Cd} = s_C > 0 ? s_C - \text{eduB}\cdot\gamma\cdot e_S : 0$.
  - $v_{\text{lin}} = a_{Cd}^2 + s_{Cd}^2 + 2 a_{Cd} s_{Cd} r$, $c_{SL} = a_{Cd}(e_A + e_S r) + s_{Cd}(e_S + e_A r)$.
  - $\text{sdU} = \sqrt{\max(0.05, 1 - v_{\text{lin}} - \text{eduB}^2 v_Y - 2\,\text{eduB}\,\gamma\, c_{SL})}$.
  - $\text{bufB} = \text{reserve} ? -\ln(1 - \min(95, \text{buffer})/100) : 0$.
- **Childhood mortality calibration (`p.child === true`)**:
  - $chBs = \ln(\text{chSesHR})$, $chBa = \ln(\text{chAbilHR})$, $chV = chBs^2 + chBa^2 + 2 r chBs chBa$.
  - For each birth year $b$: $q_w = \text{childQ}(p, 1, b)/100$, $q_m = \text{childQ}(p, 0, b)/100$, $chH_w = -\ln(1 - q_w)$, $chH_m = -\ln(1 - q_m)$.
  - Girl birth share adjusted to leave `pctFemale` ($p_F$) at age 18:
    $$p_{F,\text{birth}} = \frac{p_F (1 - q_m)}{p_F (1 - q_m) + (1 - p_F)(1 - q_w)}$$
- **Traits & Kinetics**:
  - $s_R = \text{resil} ? \text{resistSD} : 0$, $s_Q = \text{resil} ? \text{resilSD} : 0$, $s_M = \text{maintOn} ? \text{maintSD} : 0$, $\lambda = \sqrt{\text{traitR}}$, $\lambda_E = \sqrt{1 - \text{traitR}}$.
  - $\text{rvT} = \text{rare} \land \text{rareRate} > 0 ? \Phi^{-1}(\min(0.5, \text{rareRate}/10^5)) : -\infty$.
  - $\text{pAK} = \text{pAmyK} > 0 ? \text{pAmyK} : 0$, $\text{pAKn} = \text{pAK} ? 1 - e^{-88/\text{pAK}} : 1$.
  - $\text{aNu} = \text{clamp}(\text{amyNu}, 0.02, 2)$, $\text{aNuE} = 2^{\text{aNu}} - 1$, $\text{aNuI} = 1 / \text{aNu}$.
  - $\text{tLag} = \text{lagPos} === \text{false} ? 0.05 : \max(0.02, T_{\text{POS}} - \text{tauBase})$.
  - $\text{hip20} = (\text{hipShare}/100)\cdot \text{bpf20}\cdot \text{ETIV\_REF}$, $\text{hip40} = \text{hip20}\cdot \exp(-20\cdot (\text{aging} ? \text{hipLoss} : 0)/100)$.

### 3.2 Individual Draws & Anchor Setup (`setup()`)

Given independent draws $u_k \sim \text{Uniform}(0, 1)$ and $z_k \sim \mathcal{N}(0, 1)$:

1. **Birth Year, Day & Sex**:
   - $y_b = u_{\text{birth}} \cdot (\text{birthMax} - \text{birthMin} + 1)$, $b = \text{birthMin} + \lfloor y_b \rfloor$, $\text{doy} = \lfloor (y_b - \lfloor y_b \rfloor)\cdot 365 \rfloor$, $\text{coh} = (b - 1950)/10$.
   - $\text{female} = \mathbb{I}(u_{\text{sex}} < (chOn ? chPF[b - \text{birthMin}] : \text{pctFemale}/100))$.
2. **SES & Childhood Ability**:
   - $\text{ses} = z_{\text{ses}}$, $\text{abil} = r\cdot z_{\text{ses}} + \sqrt{1 - r^2}\,z_{\text{abil}}$.
3. **Childhood Mortality (`chOn`)**:
   - $h = chH_{\text{sex}}[b] \cdot \exp(chBs\cdot \text{ses} + chBa\cdot \text{abil} - 0.5\cdot chV)$.
   - With $e_C \sim \text{Exp}(1)$: if $e_C < h$, dies before 18 at age $18 e_C / h$ (`cDie = 1`).
4. **Genetics**:
   - Two APOE alleles drawn independently: $u < \text{e4Freq} \Rightarrow 4$, else $u < \text{e4Freq} + 0.08 \Rightarrow 2$, else $3$.
   - $\text{prs} = z_{\text{prs}}$. Rare variant carrier if $z_{\text{rv}} < \text{rvT}$, assigned `PSEN1`/`APP`/`PSEN2` by `[0.7, 0.2, 0.1]`.
5. **Traits & Reserve**:
   - $R = \lambda z_0 + \lambda_E z_R$, $Q = \lambda z_0 + \lambda_E z_Q$, $M = z_M$.
   - $\text{mfac} = \exp(-s_M M - 0.5 s_M^2)$
   - $\text{bBrain} = \exp(-s_Q Q - 0.5 s_Q^2)$
   - $\text{crz} = \text{crNorm} > 10^{-6} ? (a_C\cdot \text{abil} + s_C\cdot \text{ses}) / \text{crNorm} : 0$
   - $\text{bRes} = \exp(-\text{bufB}\cdot \text{crz} - 0.5\cdot \text{bufB}^2)$, $\text{bCog} = \text{bBrain}\cdot \text{bRes}$
   - $s_T = z_{\text{sleep}}$, $e_T = \text{engSES}\cdot\text{ses} + \text{engAbil}\cdot\text{abil} + \text{engRes}\cdot z_{\text{eng}}$.
6. **Schooling & Age-40 Cognitive Baselines**:
   - $\text{eduS} = e_S\cdot\text{ses} + e_A\cdot\text{abil} + \text{eduRes}\cdot z_{\text{edu}}$, binned against `eduT` to `edu` $\in \{0,1,2,3\}$ and `eduY = [8.5, 12, 14, 16.5][edu]`.
   - $m_{\text{coh}} = \text{cohortCog}\cdot\text{coh}$, $m_{\text{abil}} = a_{Cd}\cdot\text{abil}$, $m_{\text{ses}} = s_{Cd}\cdot\text{ses}$, $m_{\text{edu}} = \text{eduB}\cdot(\text{eduY} - \text{EDU\_REF})$, $m_{\text{sex}} = (\text{female} ? 0.5 : -0.5)\cdot\text{sexMem}$.
   - $\text{mem}_0 = m_{\text{coh}} + m_{\text{abil}} + m_{\text{ses}} + m_{\text{edu}} + m_{\text{sex}} + \text{sdU}\,z_{\text{mem}}$
   - $\text{exe}_0 = m_{\text{coh}} + m_{\text{abil}} + m_{\text{ses}} + m_{\text{edu}} + \text{sdU}\,z_{\text{exe}}$
   - $\text{spd}_0 = m_{\text{coh}} + m_{\text{abil}} + m_{\text{ses}} + m_{\text{edu}} + \text{sdU}\,z_{\text{spd}}$
   - $\text{sem}_0 = a_C\cdot\text{abil} + s_C\cdot\text{ses} + \text{sdS}\,z_{\text{sem}}$
   - $\text{mot}_0 = z_{\text{mot}}$
7. **Age-20/40 Brain & Biomarker Baselines**:
   - $\text{etiv} = (\text{female} ? \text{etivF} : \text{etivM}) + \text{etivSD}\cdot(\text{tivAbil}\cdot\text{abil} + \sqrt{1 - \text{tivAbil}^2}\,z_{\text{tiv}})$
   - $z_h = \text{hipAbil}\cdot\text{abil} + \sqrt{1 - \text{hipAbil}^2}\,z_{\text{hip}}$, $\text{hipRate} = \text{agingOn}\cdot(\text{hipLoss} - \text{hipLossSD}\cdot z_h)$, $\text{hip}_0 = \max(0.5, \text{hip20}\cdot\exp(-20\,\text{hipRate}/100))$, $\text{knee} = \text{hipKnee} + \text{hipKneeSD}\cdot z_{\text{knee}}$
   - $z_c = \text{ctxHipR}\cdot z_h + \sqrt{1 - \text{ctxHipR}^2}\,z_{\text{ctx}}$, $\text{ctx}_0 = \max(0.5, \text{ctxMean} + \text{ctxSD}\cdot z_c)$
   - $z_b = \text{bpfHipR}\cdot z_h + \sqrt{1 - \text{bpfHipR}^2}\,z_{\text{wb}}$, $\text{wbSlope} = \max(0, \text{agingOn}\cdot(\text{wbAge}\cdot\text{mfac}\cdot\text{fxA} - \text{wbSD}\cdot z_b))$, $\text{bpf}_0 = \text{clamp}(\text{bpf20}\cdot(1 - 20\,\text{wbSlope}/100), 0.4, 0.95)$
   - $\text{wmh}_{50} = p.\text{wmh50}\cdot\exp(\text{wmhSD}\cdot z_{\text{wmh}})$
   - $tb = \text{tauBase} + \text{tauBaseSD}\cdot z_{\text{tauBase}}$, $\text{part} = \text{partRate}\cdot\exp(\text{partSD}\cdot z_{\text{part}} - 0.5\cdot\text{partSD}^2)$, $\text{ptau}_0 = \text{ptauBase}\cdot\exp(\text{ptauSD}\cdot z_{\text{ptau}})$
   - $\text{cl}_b = \text{amyBase} + \text{amyBaseSD}\cdot z_{\text{amyB}}$, $\text{cl}_{\max} = \text{amyMax}\cdot\exp(\text{amyMaxSD}\cdot z_{\text{amyM}})$
8. **Event Onset Ages**:
   - **Amyloid onset ($a_{\text{On}}$)**:
     - $f_{E4} = (n_4 === 2 \land \text{gen} \land \text{e44HR} > 0) ? \text{e44HR} : \exp(\ln(\text{e4HR}) n_4)$ (when `gen` off, $\ln(\text{e4HR})=0 \Rightarrow 1$)
     - $f_{E2} = \exp(\ln(\text{e2HR}) n_2)$, $f_{\text{PRS}} = \exp(\ln(\text{prsHR})\,\text{prs} - 0.5\ln^2(\text{prsHR}))$, $f_{\text{Res}} = \exp(-s_R R - 0.5 s_R^2)$, $f_{\text{Sleep}} = \exp(l_{SA} s_T - 0.5 l_{SA}^2)$ where $l_{SA} = \text{fxS}\cdot(\text{sleep} ? \ln(\text{sleepAmy}) : 0)$
     - With $E_A \sim \text{Exp}(1)$: $a_{\text{On}} = 70 + \frac{1}{\alpha_A}\ln\!\left(\frac{E_A \alpha_A}{h_{70} f_{E4} f_{E2} f_{\text{PRS}} f_{\text{Res}} f_{\text{Sleep}}} + \text{expA0}\right)$ (if AD off: `999`; if rare variant & AD on: $\max(18, \text{rvX} - 25)$).
   - **AD timing (`retime`)**:
     - $f_0 = \text{clamp}((20 - \text{cl}_b)/\text{cl}_{\max}, 0.02, 0.9)$
     - $a_{\text{Mid}} = a_{\text{On}} + \frac{1}{\text{amyK}}\ln\!\left(\frac{f_0^{-\text{aNu}} - 1}{\text{aNuE}}\right)$
     - $d_A = \text{clamp}(a_{\text{On}} - 70, -30, 40)$, $t_{\text{On}} = a_{\text{On}} + \text{lag}\cdot\exp(\text{lagSD}\cdot z_{\text{lag}} - (\text{lagAge}/100) d_A)$
     - $k_T = \text{tauK}\cdot\exp(\text{tauKSD}\cdot z_{\text{tauK}} - 0.5 s_R R)\cdot(\text{gen} ? \text{tauE4}^{n_4} : 1)\cdot(\text{female} ? \text{tauFem} : 1)\cdot(\text{rv} ? 2.5 : 1)$
     - $t_{\max} = \text{tauMax}\cdot\exp(\text{tauMaxSD}\cdot z_{\text{tauMax}})\cdot(\text{rv} ? 1.5 : 1)$
     - $t_{\text{Mid}} = t_{\text{On}} + \frac{1}{k_T}\ln(\max(1.0001, t_{\max}/\text{tLag}) - 1)$
   - **LATE onset ($l_{\text{On}}$)**:
     - With $E_L \sim \text{Exp}(1)$, $e_a = \exp(\alpha_L(\text{clamp}(a_{\text{On}}, 40, 130) - 85))$, $H_1 = \frac{h_{85}}{\alpha_L}(e_a - \text{expL0})$, $m_L = \text{fxD} === 1 ? \text{lateAD} : \text{lateAD}^{\text{fxD}}$:
     - If $E_L \le H_1$: $l_{\text{On}} = 85 + \frac{1}{\alpha_L}\ln(E_L \alpha_L / h_{85} + \text{expL0})$; else $l_{\text{On}} = 85 + \frac{1}{\alpha_L}\ln\!\left(\frac{(E_L - H_1)\alpha_L}{h_{85} m_L} + e_a\right)$.
   - **Cardiovascular risk onset ($ms_{\text{On}}$)**:
     - $f_{\text{CvSES}} = \exp(-\ln(\text{metsSES})\cdot\text{ses} - 0.5\ln^2(\text{metsSES}))$, $f_{\text{CvEng}} = \exp(l_{EC} e_T - 0.5 l_{EC}^2)$, $f_{\text{CvSleep}} = \exp(l_{SC} s_T - 0.5 l_{SC}^2)$.
     - $ms_{\text{On}} = 25 + E_{MS} / (\lambda_{\text{MS}} f_{\text{CvSES}} f_{\text{CvEng}} f_{\text{CvSleep}})$.
   - **WMH lesion onset ($w_{\text{On}}$)**:
     - Piecewise integration over segments split at sorted $\text{cuts} = \{ms_{\text{On}}, a_{\text{On}}\} \cap (40, 200)$ with hazard $m \cdot h_{W85}\cdot e^{\alpha_W(a - 85)}$ where $m = (\mathbb{I}_{a_0 \ge ms_{\text{On}}} \text{wmhHR}^{\text{fxC}})(\mathbb{I}_{a_0 \ge a_{\text{On}}} \text{amyWMH}^{\text{fxD}})$.
     - $w_{\text{Grow}} = (\text{wmhGrow}/100)\cdot\exp(\text{wmhGrowSD}\cdot z_{wG})$, $w_{\text{Top}} = \max(2\cdot\text{wmhSeed}, \text{wmhCap}\cdot\exp(\text{wmhCapSD}\cdot z_{wC}))$.
   - **Terminal decline pace**:
     - $t_{\text{Pace}} = \exp(\text{termSD}\cdot z_{\text{tPace}} - 0.5\cdot\text{termSD}^2)$, $t_{\text{Rate}} = \text{termRate}\cdot t_{\text{Pace}}$.
   - **Sex moderators (`sexFactors`)**:
     - For women (`female === 1`): $fx_A = \text{sexAging}$, $fx_C = \text{sexCV}$, $fx_D = \text{sexAD}$, $fx_S = \text{sexSleep}$, $fx_E = \text{sexEng}$, $fx_L = \text{sexLate}$; all `1` for men. Note: hazard ratio links scale as $\text{HR}^{fx}$ while additive/rate links scale linearly as $w \cdot fx$.

---

## 4. Annual Life-Course Trajectory Equations (`live()`)

### 4.1 Interventions (`iv`)
When an intervention `{ a0, kind, x }` is active (`ivA0 = max(40, iv.a0)`, `ivS = max(0, 1 - x)` where `x` is fractional for `%` kinds or SD for `sleep`/`eng`):
- `"aging"`: aging clock $a_{\text{AG}} = a > \text{ivA0} ? \text{ivA0} + (a - \text{ivA0})\,\text{ivS} : a$; rates scaled by `agF = (a >= ivA0) ? ivS : 1` (random-walk drift scaled by $\sqrt{\text{agF}}$).
- `"ad"`: AD clock $a_{\text{AD}} = a > \text{ivA0} ? \text{ivA0} + (a - \text{ivA0})\,\text{ivS} : a$.
- `"amy"`: clears plaque from `a > ivA0`: $cl = cl_b + \text{ivS}(cl_C - cl_b)$.
- `"tau"`: removes AD tau from `a > ivA0`: $\text{tad} = \text{ivS}\cdot t_{\text{Path}}$.
- `"cv"`: scales lesion clock after `max(ivA0, wOn)` by `ivS`, vascular atrophy/mortality/sleep/eng effects by `cvF` (`a >= ivA0`) and `cvL` (`a > ivA0`).
- `"sleep"`: reduces sleep disruption $S$ by `ivX` SD from `a > ivA0`.
- `"eng"`: raises engagement $E$ by `ivX` SD (`a > ivA0` for display, `a >= ivA0` for rate protection `Er`).

### 4.2 Causal Chain Equations at Age $a \ge 40$

1. **AD Cascade (`ad` vs `adx`)**:
   - Let `adxOn = !!p.adx && !p.ad`; when `adxOn` is false, weights are $(w_L, w_C, w_A) = (1, 0, 0)$ and $\text{adDrv} = 0$ (exact parity with `ad_cascade_basic`).
   - Amyloid PET (Richards curve):
     $$cl_C = cl_b + cl_{\max} \cdot \left(1 + \text{aNuE}\cdot e^{-\text{amyK}(a_{\text{AD}} - a_{\text{Mid}})}\right)^{-1/\text{aNu}}, \quad cl = (ivAM \land a > ivA0) ? cl_b + ivS(cl_C - cl_b) : cl_C$$
     $$\text{af} = \text{clamp}\!\left(\frac{cl - 12}{88},\, 0,\, 1\right)$$
   - AD Tau (`tadC` untreated, `tPath` plaque-driven under `adx`):
     $$\text{tadC}(a) = \frac{t_{\max}}{1 + e^{-k_T (a_{\text{AD}} - t_{\text{Mid}})}}$$
     If `ivAM && a > ivA0 && adDrv > 0`:
     $$t_{\text{Path}} \mathrel{+}= (\text{tadC}(a) - \text{tadC}(a-1))\cdot\left(1 - \text{adDrv} + \text{adDrv}\cdot\frac{f_{At}(a-1) + f_{At}(a)}{2}\right)$$
     else $t_{\text{Path}} = \text{tadC}(a)$. Then $\text{tad} = (ivTA \land a > ivA0) ? ivS\cdot t_{\text{Path}} : t_{\text{Path}}$.
   - Age-related tau (PART): $t_{\text{part}} = (a_{\text{AG}} > 50) ? \text{part}\cdot(a_{\text{AG}} - 50) : 0$.
   - Total Tau PET: $\tau = tb + t_{\text{part}} + \text{tad}$.
   - Tau positivity crossing (`tPrev < 1.30 && tau >= 1.30`): fractional crossing age $x = t_{\text{Prev}} < 0 ? a : a - 1 + \frac{1.30 - t_{\text{Prev}}}{\tau - t_{\text{Prev}}}$, setting $n_{\text{On}} = x + d_N$ ($d_N = \text{nLag}\cdot e^{\text{nLagSD}\cdot z_N}$) and $c_{\text{On}} = n_{\text{On}} + d_C$ ($d_C = \text{cLag}\cdot e^{\text{cLagSD}\cdot z_C}$). (Untreated counterpart tracks $n_{\text{OnN}}, c_{\text{OnN}}$ via $\tau_N = tb + t_{\text{part}} + \text{tadC}$.)
   - 1-year ramp fractions: $g_N = \text{clamp}(a - n_{\text{On}}, 0, 1)$, $g_C = \text{clamp}(a - c_{\text{On}}, 0, 1)$ (and $g_{Nn}, g_{Cn}$ for untreated path).
   - Weighted tau driver:
     $$\text{tadE} = w_L\cdot\text{tad}, \quad \text{tadX} = (w_C r_{Cx} + w_A r_{Ax})\cdot\text{tadC}, \quad \text{tadW} = \text{tadE} + \text{tadX}$$
     where under `ivAM && a >= ivA0`, $r_{Ax} = 0.5(f_{At}(a) + f_{At}(a+1))$, $r_{Cx} = 1 - \text{adDrv} + \text{adDrv}\cdot r_{Ax}$; under `ivTA && a >= ivA0`, $r_{Cx} = \text{clamp}(\frac{f_{Tt}(a+1)\text{tadAt}(a+1) - f_{Tt}(a)\text{tadC}}{\text{tadAt}(a+1) - \text{tadC}}, 0, 1)$; else $r_{Ax}=r_{Cx}=1$.
   - Cumulative tau-years $D$ updated each year end: $D \mathrel{+}= \text{tadE}\cdot g_C + \text{tadX}\cdot g_{Cn}$.
   - Saturation transform (`adOn = p.adOnsets !== false`): $c_T = \text{cogCap} > 0 ? \text{cogCap}(1 - e^{-D/\text{cogCap}}) : D$.
   - Plasma pTau217:
     $$af_P = p_{AK} ? \text{clamp}\!\left(\frac{1 - e^{-(cl - 12)/p_{AK}}}{1 - e^{-88/p_{AK}}}, 0, 1\right)\mathbb{I}_{cl > 12} : af$$
     $$\text{ptau} = \text{ptau}_0 \cdot \exp\!\left((a_{\text{AG}} > 60 ? p_{\text{Age}}(a_{\text{AG}} - 60) : 0) + \ln(\text{pAmyX})\,af_P + \ln(\text{pTauX})\,\frac{\text{tad}}{t_{\max}}\right)$$
     where $p_{\text{Age}} = (p.\text{pAge}/100)\cdot\text{ag}\cdot fx_A$.

2. **LATE (`late`)**:
   - 8-year linear ramp: $lf = \text{clamp}((a - l_{\text{On}})/8, 0, 1)$.

3. **Cardiovascular & WMH (`mets`)**:
   - $ms = (a \ge ms_{\text{On}})$.
   - Background WMH (Aging chain, `gW = (wmhAge / 100) * mf`): $w_{\text{bg}} = \text{wmh}_{50}\cdot\exp(g_W (a_{\text{AG}} - 50))$.
   - Lesion WMH (`wRat = wTop / wmhSeed - 1`): $w_{\text{les}} = a > w_{\text{On}} ? \frac{w_{\text{Top}}}{1 + w_{\text{Rat}} e^{-w_{\text{Grow}} wd}} - \text{wmhSeed} : 0$.
   - $\text{wmh} = w_{\text{bg}} + w_{\text{les}}$.
   - $\log_2$ excess above 1 mL: $l_{wp} = \max(0, \log_2(\text{wmh}))$, $l_{bp} = \max(0, \log_2(w_{\text{bg}}))$, $l_{sp} = l_{wp} - l_{bp}$.

4. **Sleep (`sleep`)**:
   $$S(a) = \text{slOn}\cdot\left(\text{sleepSD}\cdot s_T + \text{sleepAge}\frac{a - 40}{10} + (ms ? \text{sleepCV}\cdot fx_C\cdot cv_L : 0) + \text{sleepAD}\cdot fx_D\cdot \text{tadW} - (ivSL \land onL ? ivX : 0)\right)$$

5. **Engagement (`engage`)**:
   $$E_0(a) = \text{enOn}\cdot\left(e_T - (a > 60 ? \text{engAge}\frac{a - 60}{10} : 0) - (a \ge 65 ? \text{engRetire} : 0) - (\text{dem} ? \text{engDem} : 0) - (ms ? \text{engCVill}\cdot fx_C\cdot cv_L : 0)\right)$$
   $E = E_0 + (\text{enOn} \land ivEN \land onL ? ivX : 0)$, $E_r = E_0 + (\text{enOn} \land ivEN \land on ? ivX : 0)$.

6. **Falling Resilience Multiplier (`vm`)**:
   - Default OFF (`resFallDbl = 0`). When `resil && resFallDbl > 0 && a > resFallAge`:
     $$vm = 2^{(a - \text{resFallAge}) / \text{resFallDbl}}, \quad b_C = b_{\text{Cog}}\cdot vm$$
   - Else $vm = 1$.

7. **Domain Cognition & Motivation (before floor)**:
   - AD toll: $\text{ad}_M = b_C (\tau_{\text{Mem}} fx_D c_T + \text{amyMem}\cdot fx_D \text{af}\cdot g_C)$ (likewise `spd`, `exe`; `mot` has $\tau_{\text{Mot}}$ only).
   - LATE toll: $lt_M = b_C \cdot \text{lateMem}\cdot fx_L\cdot lf$ (likewise `spd`, `exe`).
   - WMH lesion toll (`cv`) & background toll (`wk`, Aging): $cv_M = \text{wmhMem}\cdot fx_C\cdot l_{sp}\cdot vm$, $wk_M = \text{wmhMem}\cdot fx_C\cdot l_{bp}\cdot vm$ (likewise `spd`, `exe`, `mot`).
   - Terminal decline accumulated fall: $tq = t_R > 0 \land a > tm_{\text{On}} ? t_R (a - tm_{\text{On}}) : 0$.
   - Brain-to-memory link: $\text{brain} = \text{hipMem}\cdot(\text{hip} - \text{hip40})$ (`hipMem = 0` by default).
   - Domain totals:
     - $\text{mem} = \text{mem}_0 - a_{\text{Mem}} - wk_M + o_{Ms} + e_{\text{Mem}} - \text{ad}_M - lt_M - cv_M - \text{sleepMem}\,fx_S\,S + \text{brain} - tq$
     - $\text{spd} = \text{spd}_0 - a_{\text{Spd}} - wk_S + o_{Ss} + e_{\text{Spd}} - \text{ad}_S - lt_S - cv_S - \text{sleepSpd}\,fx_S\,S - tq$
     - $\text{exe} = \text{exe}_0 - a_{\text{Exe}} - wk_E + o_{Es} + e_{\text{Exe}} - \text{ad}_E - lt_E - cv_E - \text{sleepExe}\,fx_S\,S - tq$
     - $\text{mot} = \text{mot}_0 - a_{\text{Mot}} - wk_O + e_{\text{Mot}} + \text{engMot}\,fx_E\,E - \text{ad}_O - cv_O - \text{sleepMot}\,fx_S\,S$
     - $\text{sem} = \text{sem}_0 + \text{semAge}\cdot ag\cdot fx_A\cdot(a_{\text{AG}} - 40) + o_{Sm} - b_C \cdot\text{tauSem}\cdot fx_D\cdot F(D_{\text{sem}}) - tq$ (where $D_{\text{sem}}$ increments by `tadW` once `cdr >= semCdr = 9.5`).

8. **Behavioral Floor (`flr(s0, x)`)**:
   - Let $cf = \text{cogFloor}$ (`6`), $cf_K = cf / 2$ (`3`), $d = s_0 - x$.
   - If $cf > 0 \land d > cf_K$: $\text{flr}(s_0, x) = s_0 - cf_K - cf_K\cdot(1 - e^{-(d - cf_K)/cf_K})$; else $x$.
   - Applied to `mem`, `spd`, `exe`, `mot`, `sem` outputs **only after** clinical staging (`g`, dementia, MMSE, CDR-SB use unfloored values!).

9. **Annual Increments to Age $a + 1$**:
   - Engagement protection factors (using $E_r$): $f_C = \exp(-b_{EC} E_r)$, $f_B = \exp(-b_{EB} E_r)$, $pc = 1 - f_C$.
   - Aging loss increments:
     - $d_{\text{Mem}} = (r_{\text{Mem}}\cdot\text{cogRate}[a] + l_{\text{Mem}}\cdot\mathbb{I}_{a \ge \text{linAge}})\cdot agF$
     - $d_{\text{Spd}} = (r_{\text{Spd}}\cdot\text{cogRate}[a] + l_{\text{Spd}}\cdot\mathbb{I}_{a \ge \text{spdLinAge}})\cdot agF$
     - $d_{\text{Exe}} = (r_{\text{Exe}}\cdot\text{cogRate}[a] + l_{\text{Exe}}\cdot\mathbb{I}_{a \ge \text{linAge}})\cdot agF$
     - $d_{\text{Mot}} = r_{\text{Mot}}\cdot\text{accelRate}[a]\cdot agF$
     - $a_{\text{Dom}} \mathrel{+}= d_{\text{Dom}}$, $e_{\text{Dom}} \mathrel{+}= d_{\text{Dom}}\cdot pc$.
   - Personal Cognitive Drift (`a >= driftAge`):
     - Growth factor: $\text{grw}(a) = (\text{driftDbl} > 0 \land a < \text{driftTop}) ? 2^{(a - \text{driftTop})/\text{driftDbl}} : 1$.
     - Domain step: $m_{Dr}\cdot\sqrt{agF}\cdot z_{\text{drift}}(q, a)\cdot\text{grw}(a)$ with domain offsets $q \in \{100:\text{mem}, 300:\text{spd}, 500:\text{exe}, 700:\text{sem}, 900:\text{gDrift}\}$.
   - Brain Atrophy Rates ($\%/y$, capped at $50\%/y$ total per region):
     - Hippocampal knee weight: $w_K = \frac{1}{1 + e^{-(a - \text{knee})/2}}$, $pk = \max(0, a - \text{knee})$.
     - $h_A = \big((1 - w_K)h_{\text{Pre}} + w_K \cdot \text{hipSlope}\cdot(1 + \text{hipAcc}\cdot pk)\cdot \frac{\text{hipAt40}}{\text{hip}}\big)\cdot agF$, where `hipAcc` $= p.\text{hipAcc} / 1000$.
     - $h_E = h_A (f_B - 1)$, $h_D = b_{\text{Brain}} g_N (\tau_{\text{Hipp}} fx_D \text{tadE} + \text{amyHipp} fx_D \text{af}) + b_{\text{Brain}} g_{Nn} \tau_{\text{Hipp}} fx_D \text{tadX}$, $h_L = b_{\text{Brain}} \text{lateHipp} fx_L lf$, $h_M = ms ? \text{metsAtrophy} fx_C cv_F : 0$.
     - Cortex & Whole Brain similarly: $c_A = r_{\text{Ctx}}\cdot\text{accelRate}[a]\cdot agF$, $w_A = (\text{wbAbs}/\text{bpf})\cdot agF$, plus engagement/AD/LATE/CV terms.
     - Multiplicative annual update: $\text{hip} \mathrel{*}= (1 - r_H/100)$, $\text{ctx} \mathrel{*}= (1 - r_C/100)$, $\text{bpf} \mathrel{*}= (1 - r_W/100)$.
   - **Young Adulthood Back-Calculation (`18 <= a < 40`)**:
     - Accumulates total changes over `18..39` (`yA, yM, yC, yL, yLs, yW..yWg`) and subtracts remaining pre-40 change at each age `18..39`, holding brain volumes at age-20 levels for ages `< 20`. Survival over `18..39` uses independent exponential draw `eYoung` so lives reaching 40 are bit-identical to a world starting at 40.

### 4.3 Adult Mortality & Terminal Phase over $[a, a+1)$

$$\mu_0 = \text{gomp}[a] \cdot \text{fixHR} \cdot \big(ms ? \text{hrMets}^{cv_F} : 1\big) \cdot \big(\text{dem} ? \text{hrStage}(\text{cdr}) : 1\big) + 0.0005 + (\text{dem} ? \text{rvM} : 0)$$

where $\text{fixHR} = \exp(\mathbb{I}_{\text{female}}\ln(\text{femHR}) + \ln(\text{sesHR})\,\text{ses} + \ln(1 - \text{mortImprove}/100)\,\text{coh})$, and `hrStage(cdr)` is:
- `cdr <= 4` $\to$ `demHR` (`1.82`)
- `4 < cdr <= 9` $\to$ `demHR1` (`2.92`)
- `9 < cdr <= 15.5` $\to$ `demHR2` (`3.85`)
- `cdr > 15.5` $\to$ `demHR3` (`9.52`)

When `termOn` is active:
- Before terminal phase onset (`a < tmOn`): $r_T = \mu_0 \cdot t_{\text{Share}}\cdot t_{\text{Lead}}$, $\mu_S = \mu_0 (1 - t_{\text{Share}})$. If $H_T + r_T \ge e_{\text{Tm}}$, phase begins at $tm_{\text{On}} = a + \frac{e_{\text{Tm}} - H_T}{r_T}$, and remaining Weibull risk over $[tm_{\text{On}}, a+1)$ is $s_1^3$ with $s_1 = (a + 1 - tm_{\text{On}})/t_{\text{Scl}}$, so $\mu = \mu_S + s_1^3$.
- During terminal phase (`a >= tmOn`): $s_0 = (a - tm_{\text{On}})/t_{\text{Scl}}$, $s_1 = (a + 1 - tm_{\text{On}})/t_{\text{Scl}}$, $\mu = \mu_0(1 - t_{\text{Share}}) + s_1^3 - s_0^3$.
- Death occurs during $[a, a+1)$ when $H + \mu \ge e_{\text{Death}}$ at exact age $\text{death} = a + (e_{\text{Death}} - H)/\mu$.

*(Note on SSA 2023 table: v104 simulates adult mortality via the parametric Gompertz + background hazard above rather than a 1-year lookup table, uses SSA Bell & Miller 2005 cohort probabilities `CH18` for ages `< 18`, and validates the simulated 2023 period life table from age 40 against the SSA 2023 period life table benchmark of ~83 yrs [W: 85, M: 81].)*

---

## 5. Clinical Mapping & Exceptional Aging Rules

- **Global cognition (`g`)**: $g = (\text{mem} + \text{spd} + \text{exe}) / 3$ (unfloored).
- **Dementia criterion**: at age 40, $g_0 = g + (\text{ad}_M + \text{ad}_S + \text{ad}_E)/3$. Dementia triggers permanently when $g \le \text{demThresh}$ (`-2.3`) **and** $g_0 - g \ge \text{demDecline}$ (`1.2`).
- **MMSE (`0..30`, whole points)**:
  $$\text{MMSE} = \text{round}\!\left(30 - \frac{30}{1 + e^{(\text{mmseMid} + g)/0.75}}\right), \quad \text{mmseMid} = 3.4$$
- **CDR-SB (`0..18`, half points)**:
  - Pre-dementia: $\text{below} = \text{demThresh} - g$, $sv = \min(\text{below},\, (g_0 - g) - \text{demDecline})$, $\text{cdr} = \frac{1}{2}\text{round}\!\left(5\cdot \exp(\min(0, sv) / \text{cdrW})\right)$.
  - Post-dementia (`cdrLin = true`): $\text{cdr} = \frac{1}{2}\text{round}\!\left(2\cdot\min(18,\, 3 + \text{cdrL}\cdot\max(0, \text{below}))\right)$ where $\text{cdrL} = 6 / \text{cdr9}$.
  - Post-dementia legacy (`cdrLin = false`): $\text{cdr} = \frac{1}{2}\text{round}\!\left(2\cdot(3 + 15(1 - e^{-\max(0, \text{below})/\text{cdrS}}))\right)$.
- **CDR Global & Clinical Stage**:
  - `cdrGlobal(sb)`: `0` (`0`), `0.5` (`0.5–4`), `1` (`4.5–9`), `2` (`9.5–15.5`), `3` (`16–18`).
  - `stageOf(sb, dem)`: `2` Dementia (`dem = true`), `1` MCI (`!dem && sb > 0`), `0` Unimpaired (`!dem && sb === 0`).
- **SuperAgers (`nwRule`, Harrison & Rogalski)**:
  - Living in `studyYear` aged $\ge 80$, dementia-free.
  - Episodic memory $\ge \mu_{\text{mem}}(56..66, \text{ND}) + \text{saThr}\cdot\sigma_{\text{mem}}(56..66, \text{ND})$ (note: `saThr = 0` by default).
  - Executive function and semantic memory each $\ge \mu_{\text{5y}} - 1\cdot\sigma_{\text{5y}}$ within dementia-free 5-year age bands from 80 (`80–84, 85–89, ...`; tail bands with `< 40` people merge downward into the previous band).
- **Maintainers (`josClass` / `josRef`, Josefsson et al. 2012)**:
  - OLS slope through $n \in \{2, 3, 4\}$ tests spaced 5 years apart:
    - $n=2$: $(y_1 - y_0)/5$
    - $n=3$: $(y_2 - y_0)/10$
    - $n=4$: $(-7.5 y_0 - 2.5 y_1 + 2.5 y_2 + 7.5 y_3)/125$
  - Final score $\text{FS} = y_0 + 15\cdot\text{slope}$.
  - Pattern-mixture cohort $\text{AFS} = \bar{y}_{0,\text{all}} + 15\cdot\bar{\text{slope}}_{n \ge 2}$.
  - Maintainer if $\text{FS} - \text{AFS} \ge \text{mtSD}\cdot\text{SD}$; decliner if $\le -\text{mtSD}\cdot\text{SD}$ (check uses within-pattern pooled SD; `mtRef` uses complete-case pooled SD).

---

## 6. Downstream Measurement & Attrition (`msAt`, `mxStatus`)

Let $\mu_k, \sigma_k$ be the population mean and SD in `studyYear` (on natural log scale for `MS_LOG = {ptau, wmh}`).

1. **Validity transform ($r = \text{val} < 1$)**:
   $$s = \mu_k + r (v - \mu_k) + \sqrt{1 - r^2}\,\sigma_k\,u_i$$
   with $u_i \sim \mathcal{N}(0, 1)$ fixed per `(personId, variableId)`, then exponentiated if log-scaled.
2. **Occasion error ($e_{70} = \text{err}$)**:
   $$\text{SD}_{\text{err}} = \left(\text{isPct}(k) ? \frac{\text{err}}{100}\max(0, x) : \text{err}\right) \cdot \text{ageFac}^{(\text{age} - 70)/10} \cdot \text{cdrFac}^{\max(0, \text{cdr})} \cdot (\text{female} ? \text{sexFac} : 1)$$
   Only `ptau` uses percentage error (`err = 15%`, ALZpath CV).
3. **Saturating practice gains**:
   - Exposure at visit $i$ from prior attended visits $j < i$: $pe_i = \sum_{j < i} 2^{-(t_i - t_j)/p_h}$.
   - Gain: $\text{dir}(k)\cdot \max(p_c, p_1)\cdot \left(1 - \left(1 - \frac{p_1}{\max(p_c, p_1)}\right)^{pe_i}\right)$ where $\text{dir}(k) = -1$ for `{cdr, wmh, amy, ptau, tau}` (lower is better) and $+1$ for all other measures.
4. **Discretization & Bounds (`msBound`)**:
   - `mmse`: `clamp(round(x), 0, 30)`
   - `cdr`: `clamp(round(2*x)/2, 0, 18)`
   - `ptau`, `wmh`: `max(0.01, x)`
   - `wba`, `tiv`, `hip`, `ctx`, `tau`: `max(0.001, x)`
   - `mem`, `sem`, `spd`, `exe`, `mot`, `amy`: unbounded.
5. **Default Measurement Parameters**:

| Key | `err` (`e70`) | `age` | `cdr` | `sex` | `val` (`r`) | `p1` | `pc` | `ph` (y) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `mem` | `0.4` | `1` | `1` | `1` | `1` | `0.25` | `0.45` | `3` |
| `sem` | `0.3` | `1` | `1` | `1` | `1` | `0.08` | `0.15` | `3` |
| `spd` | `0.35` | `1` | `1` | `1` | `1` | `0.2` | `0.35` | `3` |
| `exe` | `0.4` | `1` | `1` | `1` | `1` | `0.2` | `0.4` | `3` |
| `mot` | `0.5` | `1` | `1` | `1` | `1` | `0.05` | `0.1` | `2` |
| `mmse` | `1.2` | `1` | `1` | `1` | `1` | `0.4` | `0.8` | `2` |
| `cdr` | `0.5` | `1` | `1` | `1` | `1` | `0` | `0` | `2` |
| `wba` | `5` | `1` | `1` | `1` | `1` | `0` | `0` | `3` |
| `tiv` | `8` | `1` | `1` | `1` | `1` | `0` | `0` | `3` |
| `hip` | `0.15` | `1` | `1` | `1` | `1` | `0` | `0` | `3` |
| `ctx` | `0.02` | `1` | `1` | `1` | `1` | `0` | `0` | `3` |
| `wmh` | `0.5` | `1` | `1` | `1` | `1` | `0` | `0` | `3` |
| `amy` | `4` | `1` | `1` | `1` | `1` | `0` | `0` | `3` |
| `ptau` | `15` (%) | `1` | `1` | `1` | `1` | `0` | `0` | `3` |
| `tau` | `0.03` | `1` | `1` | `1` | `1` | `0` | `0` | `3` |

6. **Missed Visits & Dropout (`MX_DEF`)**:
   - Defaults: `miss = 0%`, `missAge = 1.3`, `missSes = 1.2`, `missDec = 1.5`, `missDem = 2`, `drop = 0%`, `dropAge = 1.5`, `dropSes = 1.3`, `dropDec = 2`, `dropDem = 3`, `fu = true`, `iv = true`.
   - At post-entry visit $i > 0$ (if alive, $y_i < dt$):
     $$\text{fac}(k, \text{age}, \text{dec}, nd) = k_{\text{Age}}^{(\text{age}-70)/10} \cdot k_{\text{Ses}}^{-\text{ses}} \cdot k_{\text{Dec}}^{\max(0, g_0 - g(y_i))} \cdot (nd ? k_{\text{Dem}} : 1)$$
     where $nd = \neg\text{dem}_{\text{entry}} \land \lfloor \text{age} + 10^{-9} \rfloor \ge \text{demAge}$.
   - Dropout probability over interval $\Delta y = y_i - y_{i-1}$: $1 - \exp(-\lambda_{\text{drop}}\,\text{fac}_{\text{drop}}\,\Delta y)$ with $\lambda_{\text{drop}} = -\ln(1 - \text{drop}/100)$.
   - Missed visit probability: $\frac{om}{1 + om}$ with $om = \frac{\text{miss}}{100 - \text{miss}}\,\text{fac}_{\text{miss}}$.

---

## 7. Stage Rules & Defaults

- **Enrollment (`enroll`)**:
  - `rec = "pop"` ($p=1$), `"clinic"` ($p = \sigma(-1.5 z - 1)$), `"vol"` ($p = \min(1, 0.1\,e^{0.6\,\text{ses}}(ms ? 0.5 : 1)(1 + 9\sigma(-1.5 z - 1.5)))$), where $z$ is the 5-year episodic memory change z-score within 5-year age band among non-demented.
  - Multiplied by group filters (`dem`, `q`, `ses < -0.4307`, `vasc`, `old >= 90`, `men`), all `100`% by default.
- **Selection (`select`)**:
  - 12 strategies (`random`, `nondem`, `peers`, `super`, `maint`, `resil`, `resist`, `escape`, `a4`, `taupos`, `mci`, `dementia`); default `"random"`, `seed = 1`, `meas = false`.
  - Exact strategy default parameters are recorded in `select.q` in [configs/v104-baseline.json](../configs/v104-baseline.json).
- **Analysis & Follow-up (`analysis`)** and **Intervention (`interv`)**:
  - Exact defaults recorded in [configs/v104-baseline.json](../configs/v104-baseline.json).

---

## 8. The 12 Reality Checks (`wpChecks`)

Note: v104 removed the SuperAger reality check (reducing from 13 to **12 checks**).

| # | Check | Cohort / Window | Metric & Formula | Published Ref | Range | v104 Note / Puzzle |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `amyR50` | Ages `50–59` in `2008–2017` (`SRC.mayo`) | `%` with `amy >= 20` & `cdr === 0` among `!dem` | `2.7%` (Roberts et al. 2018, MCSA) | `0.5–5%` | Pass |
| 2 | `amyR80` | Ages `80–89` in `2008–2017` (`SRC.mayo`) | `%` with `amy >= 20` & `cdr === 0` among `!dem` | `41.3%` (Roberts et al. 2018, MCSA) | `33–50%` | Pass |
| 3 | `dem6569` | Ages `65–69` in `2016` (`SRC.hrs`, born `1947–1951`) | `%` with `dem` among all alive | `3%` (Manly et al. 2022, HRS-HCAP) | `1–4%` | **Known low (~0.6%)**: no FTD/alcohol/early-onset causes |
| 4 | `dem90` | Ages `90+`, earliest 10 birth years (`1926–1935`) | `%` with `dem` among all alive | `35%` (Manly et al. 2022, HRS-HCAP) | `28–43%` | Pass |
| 5 | `inc9094` | Ages `90–94`, earliest 10 birth years (`1926–1935`) | `%` new `dem` among `!pDem` at risk | `11.9%/yr` (`12.7/100 PY`, Corrada et al. 2010) | `9–17%` | Pass |
| 6 | `rAbil` | Ages `77–81`, earliest 10 birth years, `!dem` | $r(\text{abil}, g) \times \sqrt{0.85 \times 0.80}$ | `0.66` (Gow et al. 2011, LBC1921) | `0.55–0.75` | Pass |
| 7 | `hip3545` | Ages `35–45` in `1995–2012` (`SRC.fraser`), `!pDem` | Mean annual `%` hip loss `100*(h_{a-1}-h_a)/h_{a-1}` | `0.38%/yr` (Fraser et al. 2015) | `0.20–0.60%/yr` | Pass |
| 8 | `hip7079` | Ages `70–79` in `1995–2012` (`SRC.fraser`), `!pDem` | Mean annual `%` hip loss | `1.12%/yr` (Fraser et al. 2015) | `0.80–1.50%/yr` | Pass |
| 9 | `med23` | Calendar year `2023` (`SRC.life`), from age `40` | Period life-table median age at death (`l_a` from `d_a/n_a`) | `≈83` (M `81`, W `85`; SSA 2023) | `80–86 y` | Pass |
| 10 | `jMaint` | Ages `35–85` in `1990` (+ early stand-ins), `!dem`, 4 waves q5y | `%` maintainers (`FS - AFS >= SD`) with `0.4 SD` error | `18%` (Josefsson et al. 2012, Betula) | `15–21%` | Pass |
| 11 | `gorE4` | Ages `55–90` in `2010`, `!dem` at `2010` & `2014`, `n4 > 0` | Partial $r(\Delta\text{mem}/4, \Delta\text{hip}/4 \mid \text{age}_0, \text{sex})$ with `0.4 SD` & `0.15 mL` error | `0.21` (Gorbach et al. 2020, Lifebrain) | `0.06–0.35` | Pass |
| 12 | `gorNon` | Same as #11, `n4 === 0` | Same partial $r$ with errors | `0.07` (Gorbach et al. 2020, Lifebrain) | `-0.02–0.16` | Pass |

---

## 9. Settings File Format (`kind: "settings"`, `KEEP_V = 19`) & Migrations

v104 settings JSON uses `{ app: "AgingBrain Simulator", kind: "settings", v: 19, world: { p, cohort }, view?, enroll, select, measure, analysis, interv }`.  
Migrations across `v = 1..19` handle:
- Pre-`v2`: `tauSem = 0.25 -> 0.08`
- Pre-retiming AD (`cogTY`, `nLag`, `cogCap` missing -> `AD_OLD` defaults vs preserved custom `lagPos = false`, `adOnsets = false`, `cogCap = 0`)
- Pre-261010 aging (`linAge` / `resFallDbl` missing -> `AG_OLD` / `AG_V74`)
- Pre-261013 speed onset / schooling (`spdLinAge` / `eduCog` missing -> `AG_V82`)
- Before `v8`: stage dementia mortality (`demHR1–demHR3`), `memDrift`, `cdrLin`
- Before `v9`: `RF_V88` falling resilience (`resFallAge: 78, resFallDbl: 5`) replaced by late rise if untouched
- Before `v10`: `driftAge` / multi-domain drift (`driftAge: 40, memDrift: 0.105, spdDrift: 0.04, exeDrift: 0.065, semDrift: 0.02`)
- Before `v11`: `driftDbl: 7, driftTop: 60`
- Before `v12–13`: `CAL_V88` calibration & `LR_V88`/`LR_V89` late rise cut (`100% -> 70% -> 40%`)
- Before `v14`: `term` added when `LR_V89` untouched
- `v12..v14`: `lag` `14 -> 16`
- Before `v16`: `prsHR` `1.3 -> 1.25`
- Before `v17`: `maintOn` decoupled from `resil`
- Before `v18`: `hipLoss` `0.05 -> 0.35`, `hipShare` `0.64 -> 0.68`, `ptau.err` `0.03 pg/mL -> 15%`
- Before `v19`: `e4HR 2.8 -> 3.76` & `e44HR 8.93`, `amyK 0.20->0.13 / amyNu 0.5->0.2 / amyMax 110->150`, `partSD 0->0.6`, `pAmyK 0->30`, `tauHipp 2.2->3.1`.
