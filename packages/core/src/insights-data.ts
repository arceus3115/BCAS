/**
 * AUTO-GENERATED from `configs/insights.json` — do not edit manually.
 * Edit `configs/insights.json` and run `npm run sync:insights`.
 *
 * Embedded Insights & Puzzles dataset so `@bcas/core`, `@bcas/cli`, `@bcas/mcp`,
 * and `@bcas/web` work identically in browser Web Workers and installed npm packages
 * without reading monorepo-relative filesystem paths.
 */

import type { InsightsDocument } from "./types.ts";

export const RAW_V104_INSIGHTS: InsightsDocument = {
  version: 1,
  sourceVersion: "v104",
  sourceDate: "261115",
  description:
    "Institutionalized memory of modeling decisions, trade-offs, calibration limits, and unresolved empirical puzzles from Buckner Lab AgingBrain Simulator v104.",
  entries: [
    {
      id: "ins-resfall",
      title: "Resilience falls with age",
      capturedDate: "261010",
      paragraphs: [
        {
          updateDate: null,
          text: "Normal aging here is a slow linear loss from 25, small next to AD's toll. With aging that small, the AD cascade alone cannot give the oldest old the dementia seen in populations, about 35% of people 90 and older and about 13% of 90–94-year-olds newly each year. In this world it takes a median of 21 years from amyloid positivity to dementia, and amyloid's onset risk doubles only every 16 years, so dementia from AD rises only about fivefold from the late 60s to the late 90s, where populations show a twenty- to thirtyfold rise. More AD risk lifts that curve at every age rather than steepening it: amyloid positivity in unimpaired 50- and 90-year-olds and dementia at 65–69 leave their ranges long before new cases at 90–94 come close, and steeper, stronger LATE or a faster cascade for late onsets fall short too. Yet the pathology is there: half of 90–94-year-olds without dementia are amyloid-positive and a third are past AD's cognitive onset, but only about 2% a year convert. So the toll that AD, LATE and white matter lesions take on cognition doubles every 5 years from 78 (the starting settings): pathology the very old already carry turns into impairment faster, while a pathology-free brain is untouched, which keeps SuperAgers common. It is a calibration device rather than a measured mechanism, and only a narrow band of its two settings meets the checks: dementia at 90+ sits near the top of its range and amyloid positivity among unimpaired 90-year-olds near the bottom, because amyloid-positive people are the ones converting. Autopsy studies find the link between AD pathology and dementia weakens in the oldest old (Savva et al. 2009), so it is best read as reserve running out together with co-pathologies the model does not have (hippocampal sclerosis, arteriolosclerosis, microinfarcts, Lewy bodies) that travel with the pathology it does. It multiplies the level of each toll, so pathology carried for years becomes more impairing as a person ages; it leaves aging, sleep, engagement and brain volumes alone; and it switches off with Resistance and resilience.",
        },
        {
          updateDate: "261010",
          text: "261010 The 21 years above holds for the world without the fall; with resilience falling from 78 the median is 18 years. Falling resilience or late-rising aging? sets the fall beside the other way to pass the checks.",
        },
        {
          updateDate: "261014",
          text: "261014 Version 88 turns the fall off in the starting world and brings back aging's late rise in its place (Falling resilience or late-rising aging?). Because the fall multiplies the level of each toll, it also speeds decline wherever pathology is present, before diagnosis and after, and after onsets in the 80s it made dementia progress three to four times as fast as in population studies (Early dementia passes too quickly). It remains a setting under Resistance and resilience, off while the toll never doubles.",
        },
        {
          updateDate: "261023",
          text: "261023 The median of 21 years and the about fivefold rise above were computed in version 74, with aging's late rise switched off, not in version 88.",
        },
      ],
    },
    {
      id: "ins-oldest",
      title: "Falling resilience or late-rising aging?",
      capturedDate: "261010",
      paragraphs: [
        {
          updateDate: null,
          text: "Two ways of giving the oldest old their dementia both pass all 11 reality checks, so the checks cannot choose between them. In the starting world aging stays a slow linear loss, and from 78 the toll of AD, LATE and white matter lesions doubles every 5 years (Resilience falls with age). The other, the world of version 74, has no fall; instead cognitive aging gets a late rise that doubles every 6 years from 70 (at 70: episodic memory 0.0105, speed 0.0125 and executive function 0.009 SD a year), so aging itself becomes the main cause of decline after 90. Without either, dementia at 90 and older and new cases at 90–94 fall far below their ranges. Both shorten the median time from amyloid positivity to dementia, to 18 years with the fall and 19 with the late rise, against 21 with neither.",
        },
        {
          updateDate: null,
          text: "The two put similar decline into the oldest old but give it to different people, and that is what would settle it: memory trajectories in the pathology-free oldest old. Among people aged 90–94 without dementia whose amyloid (below 20 Centiloid), tau PET (below 1.30 SUVR), LATE and white matter lesions have not begun, episodic memory falls about 0.03 SD a year with the fall, against 0.17 SD in those with pathology; with the late rise it falls about 0.13 SD a year, against 0.17. Memory slopes in very old people shown to be free of these pathologies, at autopsy in clinical-pathologic cohorts or by PET and plasma markers, would decide. Published findings pull both ways: the common pathologies explain only 43% of the variation in late-life decline (Boyle et al. 2021, Brain), which leaves room for aging, while people who died at 90 or older with both AD and LATE pathology had declined more slowly than those who died younger with both (Kapasi et al. 2020, Neurology), the opposite of a toll that grows with age. The starting settings keep falling resilience until such data decide.",
        },
        {
          updateDate: "261014",
          text: "261014 Version 88 switches the starting world to the late rise, at the settings above, with resilience no longer falling. Dementia's course decided it, which the checks did not test: the fall multiplies pathology's toll and so the pace of decline before and after diagnosis, and after onsets in the 80s dementia progressed three to four times as fast as in the Cache County study (Early dementia passes too quickly); the late rise lowers everyone's level alike, without singling out the people with pathology, so the course runs smoothly through diagnosis. All 14 checks pass with it. Among people aged 90–94 without dementia, episodic memory now falls 0.14 SD a year in the pathology-free and 0.18 SD in those with pathology (0.04 and 0.19 with the fall). The test named above would still decide between them.",
        },
      ],
    },
    {
      id: "ins-onset",
      title: "When does normal decline begin?",
      capturedDate: "261013",
      paragraphs: [
        {
          updateDate: null,
          text: "Until version 82, normal aging took episodic memory, speed and executive function down from 25 at about 0.015 SD a year, so a 60-year-old had lost half an SD of memory before any pathology, and practice gains in the follow-up study then hid almost all of the decline that remained. That world passed all 11 reality checks, but it builds in one side of an open dispute. Cross-sectionally, memory falls from early adulthood; longitudinally, with practice controlled by new samples, Betula finds no episodic decline before about 60 and traces the cross-sectional fall to cohort differences in education (Rönnlund et al. 2005; Nilsson et al. 2009), as the Seattle study does for most abilities (Schaie 1994). Salthouse (2009) and Whitehall II (Singh-Manoux et al. 2012) find decline before 60, most clearly in speed and reasoning.",
        },
        {
          updateDate: null,
          text: "The starting world now follows the longitudinal data for memory and keeps early decline for speed: memory and executive function lose 0.03 SD a year from 60, speed 0.018 from 25, and each decade of birth adds 0.15 SD to the level reached, about the size of the Flynn effect. Lifetime normal memory loss by 90 is nearly unchanged (0.9 SD against 1.0); it is moved later. All 11 checks stay in range, falling resilience is still needed for the oldest old (without it, dementia at 90 and older drops to 12%), and the people who differ at each age differ for the same reasons. What changes is what studies see: true decline among 60–89-year-olds with MMSE 24 or more is 0.093 SD a year, practice now hides about three-quarters of it rather than nine-tenths, and the cross-sectional slope among the living aged 60–90 steepens from 0.55 to 0.75 SD a decade. SuperAgers aged 80–89 fall from 25% to 15%, because a reference group aged 50–65 that has lost little sets a higher bar. Both worlds pass every check, so the checks cannot choose between them; within-person change before 60, measured with new-sample practice controls in people free of pathology, would. The earlier world remains a setting away (linear onset 25 for all three domains, 0.015 SD a year, cohort gain 0.10).",
        },
        {
          updateDate: "261014",
          text: "261014 From version 88 aging's late rise does the work of falling resilience for the oldest old (Falling resilience or late-rising aging?). It adds to normal loss late in life: in people free of pathology, normal aging has taken about 0.4 SD of episodic memory by 70, 0.8 by 80 and 1.6 by 90, against 0.3, 0.6 and 0.9 without it.",
        },
      ],
    },
    {
      id: "ins-maint",
      title: "Where are the maintainers?",
      capturedDate: "261013",
      paragraphs: [
        {
          updateDate: null,
          text: "Version 85 added a reality check for memory maintainers. It applies the rule of Josefsson et al. (2012) to a study run in the simulated world the way Betula was: everyone dementia-free and aged 35–85 in 2011 who is still alive and dementia-free in 2026 is tested every 5 years with an error of 0.4 SD, and a maintainer is someone whose memory changed at least 1 SD more favorably than the mean of their 5-year age group. Betula's attrition-corrected analysis found 18% maintainers and 13% decliners among all 1,558 people tested at least twice, and 21% and 10% among those with complete data; an analysis of complete cases only found 15% and 15%. This world gives 14.1% maintainers, below the range, and 13.5% decliners, close to the published figure. In true values, without the error, it has almost no maintainers (0.0%) and 5.7% decliners: nearly every maintainer the study finds is test error.",
        },
        {
          updateDate: null,
          text: "The reason is structural. Memory here only falls, from 60 by normal aging and at any age from pathology, and nothing raises it, so most of the differences in change come from the minority with pathology. That long tail of decline widens the spread of change, and no one's change can stand 1 SD above the mean of their peers. Widening maintenance (its spread from 0.30 to 0.80) leaves both shares where they were, since it only slows a loss everyone has. Betula's shares sit near what a bell-shaped spread of change gives once error is added (about 16% on each side), which suggests that real change varies more evenly between people than it does here, with some whose memory holds or rises beyond test error. The page's own maintainer definition is absolute (little loss in the years before 85, set in the SuperAgers and maintainers box) and does find maintainers (16.5% of the living aged 85+); it is the rule relative to peers that finds none. The check is left out of range rather than tuned. The shape of the distribution of practice-corrected memory change in people free of pathology would settle it; a model change worth testing is a rate of change of each person's own that is unrelated to pathology, or gains that differ between people, judged by whether maintainers in true values rise while decliners stay near 13%.",
        },
        {
          updateDate: "261013",
          text: "261013: from version 86 the check compares with Betula's complete-case analysis (15% maintainers, 15% decliners), since the simulated study, like that analysis, keeps only people tested at every wave; 14.1% is within its range. The puzzle stands: in true values this world has no maintainers.",
        },
        {
          updateDate: "261014",
          text: "261014: version 88 tests the change suggested above. Each person's episodic memory now drifts on its own from 60, unrelated to the brain, pathology or any trait: a random step each year, with an SD of 0.105 SD. With it, 41% of the differences in 5-year memory change at 65–75 are not shared with speed and executive function, close to the 42% of episodic-memory change not shared with a general factor of change in the meta-analysis of Tucker-Drob et al. (2019); without it, 8% were. In true values the world now has 5.6% maintainers and 7.0% decliners; as measured, 14.6% and 14.3%, against Betula's 15% and 15%. A fixed slope of each person's own, tried first while resilience still fell with age, matched the same short-term variety but piled it up over the years: memory at 85 spread 40% wider than at 60, SuperAgers rose from 13% to 25%, and one dementia-free person in five gained memory over ten years. Steps that start afresh each year leave memory at 85 as widely spread as at 60 (SD 1.04 at both; 0.98 at 85 without them), and one dementia-free person in twelve gains memory from 65 to 75 (none without them). With aging's late rise, back in version 88 (Falling resilience or late-rising aging?), everyone loses more memory in their 80s: SuperAgers by the Northwestern rule are 13.7% of the dementia-free aged 80+ (19.2% with falling resilience instead), and the page's absolute maintainer definition finds 13% of the living aged 85+ (17% in version 87; almost none here without the drift).",
        },
        {
          updateDate: "261014",
          text: "261014 Version 88 then starts the drift at 40, growing until 60, and gives every cognitive domain one (Every domain drifts on its own).",
        },
        {
          updateDate: "261104",
          text: "261104 Version 102 applies Josefsson et al.'s rule as their supplement gives it. The check had taken each age group's mean final score and SD from the people tested every time; the rule takes each cohort's average final score from everyone's first test, dropouts' included, and from the rate of change of everyone tested at least twice, weighting each dropout pattern by its share, estimates the SD within each dropout pattern, and classifies everyone tested at least twice, as Betula's 18% maintainers and 13% decliners do. This world gives 16.1% and 15.5% (16.2% and 15.6% in true values); among those tested every time, 16.3% and 15.2%, against 21% and 10%. Only death ends a person's tests here, so 90% of those tested twice are tested every time and correcting for attrition moves little; Betula lost many more. The page's own maintainer definition, absolute until now (at most 0.3 SD lost over the 10 years before 85), is the same rule from 70 to 85 against each person's birth cohort: 21.8% of the living aged 85+. Every SuperAger is one, since the rule judges where 15 years of change leave memory against age peers, not how much was lost.",
        },
        {
          updateDate: "261104",
          text: "261104 Later the same day the check took in Betula's older cohorts: those aged 65–85 at the first test were born before the world's first births, so its earliest ten birth years stand in for them, one birth year at each age, as the other checks do. It now gives 16.9% maintainers and 15.1% decliners (17.0% and 15.1% in true values), and 17.5% and 14.5% among those tested every time; 80% of those tested twice are tested every time. In true values maintainers rise with age at the first test, from 14% at 35–39 to 22% at 75–79, as death takes more of those who decline. SuperAgers are now counted everywhere by the Northwestern rule, as the SuperAger check counts them: 14.5% of the dementia-free aged 80+ in true values (14.7% measured once). Every SuperAger aged 85 or older is still a maintainer; they are 36% of maintainers.",
        },
      ],
    },
    {
      id: "ins-hipmem",
      title: "Hippocampus and memory change together too closely",
      capturedDate: "261014",
      paragraphs: [
        {
          updateDate: null,
          text: "Version 87 adds a check from Gorbach et al. (2020, Lifebrain consortium): among 748 non-demented people aged 55–90 measured twice about 4 years apart, the yearly change in hippocampal volume correlated 0.21 with the change in episodic memory in APOE ε4 carriers (95% CI 0.06–0.35) and 0.07 in non-carriers (−0.02 to 0.16). Run the same way in this world, with errors of 0.15 mL and 0.4 SD at each visit, the correlations are 0.34 and 0.18: carriers at the top of their interval, non-carriers above theirs. Without the errors they are 0.82 and 0.71, so it is the errors that bring them down to the study's size.",
        },
        {
          updateDate: null,
          text: "The direction is right: carriers have more AD pathology, which shrinks the hippocampus and lowers memory together. The level is too high because in this world the two changes share nearly all their causes. Normal aging of both scales with one maintenance trait and starts at about the same age (memory's loss at 60, the hippocampal knee near 58), AD, LATE and vascular risk act on both, and memory has no change of its own beyond these. It is the gap that Where are the maintainers? points to: change in memory that differs between people for reasons outside the brain measures and pathology (practice, health, motivation, other systems), which would loosen the coupling and spread change more evenly, giving maintainers in true values. The check is left out of range rather than tuned. Error-corrected estimates of how hippocampal and memory change go together in people free of pathology would set the size of such a part.",
        },
        {
          updateDate: "261014",
          text: "261014: version 88 adds that part, a memory drift of each person's own (Where are the maintainers?), sized from the meta-analysis of Tucker-Drob et al. (2019) rather than from this check. Without the errors the correlations fall to 0.74 and 0.58; with them to 0.32 and 0.16, non-carriers at the top of their interval. A larger drift barely moves them further, because at these errors the test error is most of the measured change; drawing the errors afresh moves the non-carriers' figure by about 0.01. The errors assumed are the likelier gap: Lifebrain pooled different memory tests and scanners across six studies, and with errors of 0.55 SD and 0.25 mL at each visit the correlations average about 0.18 and 0.08 over fresh draws of the errors, inside both intervals, with or without the own drift. The study reports no reliabilities, so its errors cannot be checked; if they were that large, the coupling the model builds in fits.",
        },
      ],
    },
    {
      id: "ins-demstage",
      title: "Early dementia passes too quickly",
      capturedDate: "261014",
      paragraphs: [
        {
          updateDate: null,
          text: "Version 87 staged every life by CDR global. Among people aged 65–84 living with dementia, the stages came out 5% very mild (CDR 0.5), 23% mild, 40% moderate and 33% severe, where the Odense study, which staged a random population sample of those ages the same way, found 41%, 32%, 13% and 14% (Andersen et al. 2010). Version 88 first let the risk of death rise with the stage, using Odense's ratios: 1.82 times the risk of people without dementia when very mild, 2.92 mild, 3.85 moderate and 9.52 severe, where one ratio, 3.5, held before. That cut the severe share, but the early stages stayed rare and short: one person in six skipped very mild and mild dementia, already moderate in the year dementia began, and run Odense's way (everyone aged 65–84 staged once, then followed 14 years) the very mildly demented lived a median of 3.5 years, against Odense's 7.3.",
        },
        {
          updateDate: null,
          text: "Cognition fell far too fast after diagnosis. After an onset at 80–89, MMSE fell 5.5 points and CDR-SB rose 4.8 points in the first year, where the Cache County study, which followed incident Alzheimer dementia in a population at a mean age of 86, found 1.5 points a year and 1.0 to 1.4 (Tschanz et al. 2011). Two parts of the model did it. Resilience falls with age from 78, doubling pathology's toll every 5 years (Resilience falls with age), and it kept doing so after diagnosis, so in the oldest each further bit of pathology hit four to eight times as hard and the toll already taken kept growing. And CDR-SB climbed steepest right at diagnosis, reaching 9 only 0.5 SD below the threshold, where the crosswalk of Balsis et al. (2015), CDR-SB 4.5 at MMSE 23 and 6.5 at MMSE 20, is less than half as steep.",
        },
        {
          updateDate: null,
          text: "Version 88 slows both. Aging's late rise takes the place of the fall in resilience (Falling resilience or late-rising aging?): everyone loses a little more each year, an amount that doubles every 6 years (0.0105 SD of episodic memory at 70), so the oldest reach dementia because their level is lower, not because pathology hits them harder; when dementia begins, only the drop in engagement lets aging run a little faster. And CDR-SB climbs in a straight line from 3, reaching 9 at 0.9 SD below the threshold, which matches the crosswalk at MMSE 23 and 20. After an onset at 80–89, MMSE now falls 1.5 points in the first year and 2.0 to 2.3 a year in the next four, and CDR-SB rises 1.4 to 1.7 points a year. That is faster than in Cache County: weighted to its ages at diagnosis, each person's MMSE falls 2.1 points a year over up to 7 years and CDR-SB rises 1.6, against 1.5 and 1.4 (1.8 and 1.3 with the slowing at diagnosis tried first). Among people aged 65–84 with dementia the stages are now 17%, 44%, 27% and 12%. Run Odense's way, median survival is 5.3, 3.8, 3.0 and 2.3 years for very mild, mild, moderate and severe dementia, against 7.3, 4.3, 2.3 and 1.9, and the hazard ratios 2.9, 4.1, 5.7 and 8.3, against 1.8, 2.9, 6.2 and 8.8.",
        },
        {
          updateDate: null,
          text: "The early stages are still short of Odense's: very mild dementia is 17% of people living with dementia, against 41%, and moderate 27%, against 13%. Odense's very mild stage is a clinician's CDR global of 0.5 in someone with dementia, where the model reads it from CDR-SB 3 to 4 alone, a band of about 1 MMSE point that most cross within the year. Odense staged each case once, when dementia was found, so its ratios carry all the progression after it; applied to the current stage they count some of it twice. Odense did not include people aged 85 or older, so applying its ratios beyond 85 is an extrapolation. Dementia among people 90 and older is 38.9%, within its range (35% published).",
        },
        {
          updateDate: null,
          text: "The course no longer turns at diagnosis. For onsets at 80–89, global cognition g falls 0.17, 0.18 and 0.20 SD in the three years before and 0.21, 0.23 and 0.25 in the three after, quickening steadily as the late rise doubles; with the fall, slowed at diagnosis, it fell 0.29, 0.39 and 0.50 before and 0.20 to 0.21 after. The late rise has costs of its own. It lowers everyone's memory in the 80s and 90s: pathology-free people aged 90–94 without dementia lose 0.14 SD of memory a year (0.04 with the fall), SuperAgers by the Northwestern rule are 13.7% of the dementia-free aged 80+ (19.2% with the fall), and the page's absolute maintainers 13% (17%). And dementia that begins at 90 or later runs faster than earlier-onset dementia (MMSE 2.1 to 3.4 points a year), where Cache County found, if anything, the reverse: younger onsets declined slightly faster (p = 0.058, and not once people taking dementia drugs were left out). Semantic memory, which falls only from moderate dementia (CDR-SB 9.5), falls later and in fewer people: half reach that point before death, against three in four in version 87.",
        },
      ],
    },
    {
      id: "ins-drift",
      title: "Every domain drifts on its own",
      capturedDate: "261014",
      paragraphs: [
        {
          updateDate: null,
          text: "Version 88 first gave episodic memory a drift of its own from 60 (Where are the maintainers?), so memory held still from 40 to 60 before it began to wander, and speed and executive function changed only with aging and pathology: of the differences in 5-year change at 65–75 among people without dementia, 4% for speed and none for executive function were their own. The meta-analysis of Tucker-Drob et al. (2019) finds every domain's change partly its own, with slope communalities of .690 for processing speed, .644 for reasoning, .579 for episodic memory, .562 for working memory and .463 for verbal knowledge, and the share of change common to all domains rising from about 45% at 35 to about 70% at 85.",
        },
        {
          updateDate: null,
          text: "So the drift now starts at 40 and every cognitive domain has one: each a random step a year, tied to nothing else, the other domains included. Full steps of 0.105 SD a year for episodic memory, 0.04 for speed and 0.065 for executive function, taken as the mean of reasoning and working memory (.603), make each domain's own share of 5-year change at 65–75 41%, 31% and 41%, against 42%, 31% and 40%. Semantic memory shares almost no change with the other domains here among people without dementia, so that share cannot size its drift, which is kept small (0.02).",
        },
        {
          updateDate: null,
          text: "Steps of one size from 40 made 80–87% of change at 45–55 each domain's own, where the meta-analysis has about half: this world has little shared change before 60. Two remedies were tried against shares extrapolated from it for memory, speed and executive function at four ages (about 52/41/50% at 45–55, 47/36/45% at 55–65, 42/31/40% at 65–75 and 37/26/35% at 75–85). A drift shared by the three fits all four (56/36/51%, 45/36/42%, 42/32/40%, 41/30/38%), but only with steps of 0.10 SD a year shared and 0.07–0.12 SD own, whose differences pile up: early ability then predicts cognition at 77–81 at only 0.44 (published 0.66, range from 0.55), and new dementia at 90–94 falls below its range (8.8% a year). Steps that grow with age leave late life as it was. Growing without end, they made late-life change too much each domain's own (55/36/44% at 75–85). Growing until 60 and full from then, doubling every 7 years, they give 55/59/61%, 42/41/47%, 41/31/41% and 44/29/33%, and early ability predicts cognition at 77–81 at 0.554 (0.545 with steps of one size; 0.553 in other worlds). That is the starting world. A small shared drift (0.03) brings 45–55 closer (56/53/56%) at the cost of that margin (0.547), so it stays a setting, 0 to start.",
        },
        {
          updateDate: null,
          text: "Memory's spread among dementia-free 50–65-year-olds is 1.06 SD (1.04 with memory's drift alone, from 60). In true values the Betula-like study has 10.9% maintainers and 10.5% decliners (5.6% and 7.0% with memory's drift alone), against 14.9% and 14.3% measured with test error; 31% of the maintainers it finds are maintainers in true values, though 81% truly changed more favorably than their age group. SuperAgers are 11.8% of the living aged 85+. All 14 checks stay in range, the hippocampus–memory correlation in non-carriers on the top edge of its range (0.160).",
        },
        {
          updateDate: null,
          text: "The puzzle that remains: speed's change at 45–55 is still too much its own (59% against about 41%), and late-life memory change a little (44% against 37%). The growth is fitted to the meta-analysis, not measured. Estimates of shared and domain-specific change at midlife, corrected for practice and test error, would test it.",
        },
      ],
    },
    {
      id: "ins-term",
      title: "Where is terminal decline?",
      capturedDate: "261015",
      paragraphs: [
        {
          updateDate: null,
          text: "Aging's late rise, which gives the oldest old their dementia (Falling resilience or late-rising aging?), falls on everyone alike, and an audit against clinical-pathologic studies found that this gives too much decline to people without pathology and too little to people near death. At version 88's settings, dementia-free 90–94-year-olds whose amyloid, tau, LATE and white matter lesions had not begun lost about 0.15 SD of episodic memory a year, mostly to the late rise, and 54–56% of people who died at 90 or older without AD, LATE or heavy white matter lesions died with dementia, where the 90+ Study found 22% among people with no pathology (Kawas et al. 2015). In the Rush cohorts, among the 573 decedents with at least five assessments (of 856), global cognition declined 0.045 units a year until about 3 years before death and then more than seven times as fast, 0.319 a year (Boyle et al. 2013); here it fell only 1.3 times as fast in the last 3 years of life as in the 7 before. And across all 856, Rush's rates of decline vary between people about as much as their mean (SD 0.11 against a mean of 0.11 units a year), where here they varied about 0.6 of it.",
        },
        {
          updateDate: null,
          text: "Version 89 cut the late rise to 70% of version 88's for the earliest cohorts' dementia, which eased this only a little: pathology-free 90–94-year-olds lost 0.12 SD of memory a year, 42% of 90+ decedents without the model's pathologies died with dementia (64% of all 90+ decedents, against 54% in the 90+ Study), the last 3 years of life ran 1.4 times as fast as the 7 before, and the spread was 0.63. Cutting it further fails a check: new dementia at 90–94 falls below its range. The papers point to decline that falls on some people rather than everyone and grows steeply with age: a terminal phase tied to mortality, or pathologies the model lacks (hippocampal sclerosis, arteriolosclerosis, microinfarcts, Lewy bodies).",
        },
        {
          updateDate: "261015",
          text: "261015 Version 90 adds the first, as a seventh chain, Terminal decline: a phase that begins at a quarter of each person's own risk of death, so that about 30% of deaths after 40 follow one, lasts about 3 years and ends in death, while every cognitive domain falls 0.45 SD a year on average, at a pace that varies widely between people. It takes over decline near death, so the late rise falls to 40% of version 88's, and every check stays in range but dementia at 65–69, as before. Pathology-free 90–94-year-olds now lose 0.10 SD of memory a year; 34% of 90+ decedents without the model's pathologies die with dementia, and 58% of all 90+ decedents; the last 3 years of life run 1.9 times as fast as the 7 before; and the spread is 0.82. The phase is what allows the cut: with the late rise cut alone, new dementia at 90–94 (8.0% a year) and SuperAgers (15.1%) leave their ranges, since the phase gives the very old new cases of dementia and lowers memory in the living near death.",
        },
        {
          updateDate: null,
          text: "Two gaps remain. Rush's sevenfold is out of reach: in people with a phase, global cognition falls 3.6 times as fast in it as in the 7 years before it began (0.39 against 0.11 SD a year), because AD's toll and what is left of the late rise run steadily in the years before. And the phase falls on people with and without pathology alike, so in the 8 years before death the pathology-free decline at 53% of everyone's average rate (41% in version 89), where Rush finds minimal decline without pathology. There the common pathologies explain under a third of when terminal decline begins or how fast it runs, which leaves most of it, though not all, to a phase like this one; whether terminal decline runs faster with pathology, in people shown to be free of it, would decide whether the phase should depend on pathology. The checks are set in the starting world (seed 7): over seeds 1–6 SuperAgers average 15.7%, just above their range, where in version 89 Mayo's unimpaired 80-year-olds averaged 32.1%, just below theirs.",
        },
      ],
    },
    {
      id: "ins-recruit",
      title: "Clinic and research cohorts are not the population",
      capturedDate: "261020",
      paragraphs: [
        {
          updateDate: null,
          text: "Huszár et al. (2024) pooled 36 cohorts, nearly all from memory clinics: people with MCI and amyloid converted to dementia at 5.2 times the odds of those without (52.5% against 17.1%), and 74% of the amyloid-positive were positive for CSF p-tau181. In this population world (version 91; MCI, CDR-SB above 0, at 60–80 in the study year, followed 4 years) the odds ratio is 3.0 (40% against 18%), and only 31% of the amyloid-positive with MCI are tau PET-positive (SUVR 1.30). The difference is who is studied: people with MCI who are A+T+ convert as in the clinics (11.0 times the odds of A−T−, against 11.6), and those without amyloid at the clinics' rate (18% against 17%). Recruiting as a memory clinic does, with referrals following memory decline beyond what is usual for one's age, makes 45% of the MCI sample amyloid-positive and 44% of those tau-positive, and the odds ratio 4.0; recruiting research volunteers, better-off, healthier and concerned, makes them 49% and 49%, and 4.6.",
        },
        {
          updateDate: null,
          text: "Recruitment does not close a second gap. In research cohorts unimpaired A+T+ people progress fast: 57% to MCI or dementia within 5 years with an advanced tau read (Moscoso et al. 2025), and 49–53% within about 3.5 years (Ossenkoppele et al. 2022). Here, among people unimpaired at 60–80 in 2026, 35% do within 5 years, 44% recruited as a memory clinic, and volunteers, whose A−T− progress as rarely as research cohorts' (6% within 5 years, against 3.3% over about 3.5 years in Ossenkoppele et al. and 6.4% over 5 years in Moscoso et al., 95% CI 4.7–8.2), are no faster (35%). Run as a population study at Moscoso et al.'s ages (65–77) in 2018, midway through their years of scanning, with their amyloid cut (24.4 Centiloid), the model gives 36.9% for A+T+ and 10.7% for A−T−. Yet A+T+ memory falls here faster than in the population-based Mayo Clinic Study of Aging (0.19 SD a year at 85, against 0.10–0.13 there; Jack et al. 2019), so a stronger tau toll would fit research cohorts at the population's expense. Whether research volunteers are judged to have MCI at a milder point than population studies, where MCI here comes close to HRS-HCAP's prevalence (19% of people 65 and older here, 22% there; Manly et al. 2022), would decide it.",
        },
        {
          updateDate: null,
          text: "The same evidence lengthened the amyloid-to-tau lag from 14 to 16 years. At 14, 34% of amyloid-positive people were tau-positive (SUVR 1.25) at 70 and 59% at 85, against the Mayo Clinic Study of Aging's 31% and 52% (Jack et al. 2019), and unimpaired A+T− people turned tau-positive 6.7% a year, against about 5% for medial temporal tau in A4 (Digma et al. 2026); at 16 these are 27%, 52% and 5.3%. The A4 comparison is loose: tau-positive here means SUVR 1.30 or more in the temporal meta-ROI, a neocortical, stage C cut, whereas A4's medial temporal conversion mixes stages B and C. In people unimpaired when they turn amyloid positive, first symptoms (a first CDR-SB above 0, by Kaplan–Meier) now come a median 22 years after positivity at 60 and 13 at 80 (21 and 12 at 14 years); counting everyone who turns positive, 22 and 10, since about 22% of those turning positive at 78–82 have already had their first symptoms. Petersen et al. (2026) start their clocks at plasma %p-tau217 positivity, at 20.5 and 11.4 years; the model's own p-tau217 clock, with a threshold matched to 20 Centiloid, gives 20.3 and 12.4. The clinics' odds ratio moves further off (3.4 to 3.0), which recruitment, not the cascade, explains.",
        },
        {
          updateDate: null,
          text: "Ossenkoppele R, Pichet Binette A, Groot C, et al. Amyloid and tau PET-positive cognitively unimpaired individuals are at high risk for future cognitive decline. Nat Med 2022;28:2381–2387. doi:10.1038/s41591-022-02049-x",
        },
      ],
    },
    {
      id: "ins-hipknee",
      title: "Hippocampal loss before the knee",
      capturedDate: "261023",
      paragraphs: [
        {
          updateDate: null,
          text: "Version 89 moved the hippocampal knee from 58 to 53, partly to pass the check against the youngest group of Fraser et al. (2015), studies whose mean age was under 55, averaging 40, which found a loss of 0.38% a year (95% CI 0.14–0.62). The check counted ages 50–54, older than those studies. At 35–45, over the same years, this world lost 0.12% a year, because before the knee the hippocampus lost only 0.05% a year.",
        },
        {
          updateDate: null,
          text: "Version 98 counts ages 35–45 and sets the loss before the knee to 0.35% a year, which gives 0.38. The hippocampus's share of the brain at 20 rises from 0.64% to 0.68%, so that its volume at 40 stays at 7.91 mL on average; it is smaller later (6.72 mL at 70 against 6.96, and 5.88 at 80–84 against 6.11), and the loss at 50–54 rises from 0.37% to 0.51% a year. The knee stays at 53, which fits Fraser et al.'s older groups better than 58: with the same early loss, the world loses 0.77% a year at 60–69 and 1.05 at 70–79, against 0.71 and 1.00 with the knee at 58 (Fraser et al. 0.98 and 1.12). Nothing else moves, since the hippocampus here does not shape cognition, dementia or death: the other checks are unchanged, the Gorbach correlations stay at 0.14 and 0.07, and the association of hippocampal volume with episodic memory at 80–84 changes by at most 0.01.",
        },
        {
          updateDate: null,
          text: "Two limits. Fraser et al.'s youngest group is heterogeneous (I² 85%), and no check tests how the loss divides between 20–40 and 40–55, which the model sets as one rate.",
        },
      ],
    },
    {
      id: "ins-adx",
      title: "Amyloid's place in the cascade",
      capturedDate: "261024",
      paragraphs: [
        {
          updateDate: null,
          text: "In the AD cascade amyloid works as a timer. Becoming amyloid positive sets when tau will turn positive, about 16 years later, and tau then follows its own course whatever happens to the plaque; amyloid's own weights are small and act only from tau positivity. Clearing all plaque from the 5,891 people who are amyloid positive and unimpaired at 65–85 in 2026, as in A4, leaves the share who are tau positive 10 years later where it was, 59%, and slows their decline in episodic memory by 0.004 SD a year over 10 years, where removing AD tau slows it by 0.045. In the 760 who are amyloid and tau positive with mild impairment (CDR-SB 0.5–4.5, MMSE 22 or more), clearing plaque slows the rise in CDR-SB by 20.0% over 18 months, a one-time step that falls to 8% by 4 years. Antibodies that clear plaque slowed decline in early AD by about a quarter to a third over 18 months (van Dyck et al. 2023; Sims et al. 2023), which the AD cascade can give only as such a step.",
        },
        {
          updateDate: null,
          text: "Version 100 keeps the AD cascade as it was and adds the AD cascade expanded in its place, never on with it. The plaque drives tau's rise, all of it to start, and AD's toll, which the AD cascade takes from the tau present, comes along three weighted paths: tau's level, tau's rise and amyloid itself. The last two take the toll the untreated life would have that year, scaled by the share of its rise in tau that happens or of plaque left, so weights adding to 1 leave every untreated life, and every reality check, as the AD cascade has them; the paths part only when amyloid or tau is lowered. Clearing all plaque from the A4-like people then slows memory decline by 0.027 SD a year over 10 years with tau's level carrying the toll (tau stops rising, and 30% rather than 59% are tau positive by then, but the tau already present keeps doing harm), and by 0.048 with tau's rise or amyloid carrying it; removing AD tau slows it by 0.045, 0.047 and 0.003. In the A+T+ people with mild impairment the slowing of CDR-SB at 18 months is 22.2%, 60.5% and 60.5% with plaque cleared, and 27.5%, 57.5% and 0% with AD tau removed.",
        },
        {
          updateDate: null,
          text: "The reality checks cannot choose the weights, since every split gives the same world, and that is the puzzle left. Amyloid's own path follows the AD cascade's timetable, from the age tau would turn positive, because a toll from amyloid that began at amyloid positivity would change the world and its checks; amyloid's small weights per unit keep the AD cascade's form. Trials that clear plaque before symptoms (AHEAD 3-45; TRAILBLAZER-ALZ 3) and trials that lower tau would tell the paths apart; until they report, the weights are a hypothesis to set rather than a finding.",
        },
      ],
    },
    {
      id: "ins-earlydem",
      title: "Closing the 65–69 dementia gap: stroke, Lewy bodies, and early-onset non-AD",
      capturedDate: "261205",
      paragraphs: [
        {
          updateDate: null,
          text: "In v104, eleven of twelve reality checks pass; the lone miss is dementia prevalence at ages 65–69 in 2016 (0.72% against Manly et al. 2022 HRS/HCAP 3.0%, 95% CI 1.0–4.0%). Raising amyloid risk or shortening the 16-year amyloid-to-tau lag would violate Mayo Clinic Study of Aging amyloid checks (ab5059 already sits at 4.71% against a 5.0% ceiling) and empirical biomarker clocks. As the Buckner Lab paper notes, v104 omits acute post-stroke vascular dementia (cardiovascular only models gradual WMH volume), Lewy body / alpha-synuclein pathology, and frontotemporal or other midlife-peaking non-AD dementias.",
        },
        {
          updateDate: null,
          text: "Version 105 (schema v20; legacy v19 configs keep all three off for bit-exact v104 parity) adds three independently toggleable, empirically anchored causal chains: (1) Clinical stroke (6.0% baseline by 75 in vascular-risk-free men, doubling every 8.5y, 2.4x after vascular risk onset, 0.80x women, log-normal severity, executive/speed-predominant step-drop, 1.45x incremental mortality alongside metsHR; AHA/NHANES 2015–2023; Pendlebury & Rothwell 2009, 2019), (2) Lewy body / alpha-synuclein pathology (4.5% by 80 in amyloid-free men, hazard peaking in the 70s and plateauing at 78, 2.0x after amyloid onset, 0.55x women, hippocampal-sparing executive/speed/apathy toll; Savica et al. 2013; McKeith et al. 2017; Nedelska et al. 2015), and (3) Frontotemporal and other early-onset non-AD dementias (0.95% cumulative midlife-peaking risk centered at age 61 +/- 6.5y, 4-year executive/semantic/apathy ramp, 2.0x incremental mortality; Hendriks et al. 2021; Hogan et al. 2016; Knopman & Roberts 2011; Roberson et al. 2005).",
        },
        {
          updateDate: null,
          text: "Single-chain ablations at N=120,000 (seed 7) show that no single neurodegenerative chain closes the 65–69 gap alone (+lewy only: 0.82%; +ftld only: 0.92%), while acute clinical stroke is the largest single missing driver (+stroke only: 1.43%). Together, all three lift dem6569 to 1.71% and pass all 12/12 checks (ab5059 4.68%, ab8089 33.42%, dem90p 37.08%, inc9094 10.09% closer to Corrada et al.'s 11.9%, med23 81.90y, hmE4p 0.165, hmE4n 0.059). Across seeds 1–7, dem6569 passes 7/7 times (1.36–1.71%). Downstream, biomarker-negative cohorts now contain realistic non-AD impairment, cardiovascular interventions attenuate post-stroke injury, and anti-amyloid trials remain sharp in A4-like amyloid-selected cohorts while non-AD etiologies dilute unselected population trials.",
        },
        {
          updateDate: null,
          text: "Open puzzles remain: early_non_ad bundles FTLD with alcohol-related, TBI, and secondary early-onset dementias rather than modeling each separately; clinical stroke models a single severity-weighted event rather than recurrent multi-stroke transitions; and added vascular/LBD impairment narrows ab8089 toward its 33.0% lower edge (33.42%), underscoring the tight joint constraint between non-AD dementia incidence and cognitively unimpaired amyloid prevalence in octogenarians.",
        },
      ],
    },
  ],
};

export function createDefaultInsightsDocument(): InsightsDocument {
  return structuredClone(RAW_V104_INSIGHTS);
}
