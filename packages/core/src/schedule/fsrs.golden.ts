/**
 * Output of ts-fsrs 6.0.1 (default weights, no fuzz, no learning steps) for fixed review sequences,
 * kept as plain data. The own implementation in `fsrs.ts` was proven equal to the library over
 * random sequences before the library was removed; this file keeps that result as a golden test.
 * Times are milliseconds; `recallThreeDaysLater` is the predicted recall 3 days and 5 s after the review.
 */
export interface GoldenStep {
	at: number;
	grade: 1 | 2 | 3 | 4;
	stability: number;
	difficulty: number;
	scheduledDays: number;
	due: number;
	reps: number;
	lapses: number;
	recallThreeDaysLater: number;
}
export interface GoldenCase {
	retention: number;
	maxIntervalDays: number;
	steps: GoldenStep[];
}

export const goldenCases: GoldenCase[] = [
	{
		retention: 0.9,
		maxIntervalDays: 180,
		steps: [
			{
				at: 1772355600000,
				grade: 3,
				stability: 2.3065,
				difficulty: 2.11810397,
				scheduledDays: 3,
				due: 1772614800000,
				reps: 1,
				lapses: 0,
				recallThreeDaysLater: 0.88094796
			},
			{
				at: 1772484491583,
				grade: 2,
				stability: 5.31879273,
				difficulty: 4.75285849,
				scheduledDays: 5,
				due: 1772916491583,
				reps: 2,
				lapses: 0,
				recallThreeDaysLater: 0.93437974
			},
			{
				at: 1772624840145,
				grade: 1,
				stability: 0.90879047,
				difficulty: 8.26052864,
				scheduledDays: 1,
				due: 1772711240145,
				reps: 3,
				lapses: 1,
				recallThreeDaysLater: 0.80042386
			},
			{
				at: 1772727899792,
				grade: 3,
				stability: 2.36695152,
				difficulty: 8.24749648,
				scheduledDays: 3,
				due: 1772987099792,
				reps: 4,
				lapses: 1,
				recallThreeDaysLater: 0.88290864
			},
			{
				at: 1772936598116,
				grade: 4,
				stability: 9.08142975,
				difficulty: 7.64711984,
				scheduledDays: 9,
				due: 1773714198116,
				reps: 5,
				lapses: 1,
				recallThreeDaysLater: 0.95766223
			},
			{
				at: 1773043445722,
				grade: 1,
				stability: 1.12297778,
				difficulty: 9.21185266,
				scheduledDays: 1,
				due: 1773129845722,
				reps: 6,
				lapses: 2,
				recallThreeDaysLater: 0.82009901
			},
			{
				at: 1773151184878,
				grade: 4,
				stability: 2.95030155,
				difficulty: 8.93371891,
				scheduledDays: 4,
				due: 1773496784878,
				reps: 7,
				lapses: 2,
				recallThreeDaysLater: 0.89884825
			},
			{
				at: 1773771688915,
				grade: 1,
				stability: 0.74555666,
				difficulty: 9.63474903,
				scheduledDays: 1,
				due: 1773858088915,
				reps: 8,
				lapses: 3,
				recallThreeDaysLater: 0.78156096
			},
			{
				at: 1773960534000,
				grade: 1,
				stability: 0.27404779,
				difficulty: 9.86517285,
				scheduledDays: 1,
				due: 1774046934000,
				reps: 9,
				lapses: 4,
				recallThreeDaysLater: 0.68407496
			},
			{
				at: 1774682640578,
				grade: 4,
				stability: 2.12542006,
				difficulty: 9.80534827,
				scheduledDays: 4,
				due: 1775028240578,
				reps: 10,
				lapses: 4,
				recallThreeDaysLater: 0.87463437
			},
			{
				at: 1774854585319,
				grade: 1,
				stability: 0.52753856,
				difficulty: 9.92124767,
				scheduledDays: 1,
				due: 1774940985319,
				reps: 11,
				lapses: 5,
				recallThreeDaysLater: 0.74796322
			},
			{
				at: 1774915149163,
				grade: 2,
				stability: 0.52753856,
				difficulty: 9.9329489,
				scheduledDays: 2,
				due: 1775087949163,
				reps: 12,
				lapses: 5,
				recallThreeDaysLater: 0.74796322
			},
			{
				at: 1775292500741,
				grade: 2,
				stability: 1.19293063,
				difficulty: 9.94071673,
				scheduledDays: 2,
				due: 1775465300741,
				reps: 13,
				lapses: 5,
				recallThreeDaysLater: 0.82560102
			},
			{
				at: 1776255910138,
				grade: 3,
				stability: 3.33939622,
				difficulty: 9.92600438,
				scheduledDays: 3,
				due: 1776515110138,
				reps: 14,
				lapses: 5,
				recallThreeDaysLater: 0.90719276
			}
		]
	},
	{
		retention: 0.8,
		maxIntervalDays: 180,
		steps: [
			{
				at: 1772359200000,
				grade: 2,
				stability: 1.2931,
				difficulty: 5.11217071,
				scheduledDays: 4,
				due: 1772704800000,
				reps: 1,
				lapses: 0,
				recallThreeDaysLater: 0.83284941
			},
			{
				at: 1773152029091,
				grade: 1,
				stability: 0.51217334,
				difficulty: 8.37863212,
				scheduledDays: 2,
				due: 1773324829091,
				reps: 2,
				lapses: 1,
				recallThreeDaysLater: 0.74507168
			},
			{
				at: 1774119433941,
				grade: 4,
				stability: 6.95621754,
				difficulty: 7.8220749,
				scheduledDays: 23,
				due: 1776106633941,
				reps: 3,
				lapses: 1,
				recallThreeDaysLater: 0.94707757
			},
			{
				at: 1774146085742,
				grade: 1,
				stability: 0.97993671,
				difficulty: 9.2693592,
				scheduledDays: 3,
				due: 1774405285742,
				reps: 4,
				lapses: 2,
				recallThreeDaysLater: 0.8074978
			},
			{
				at: 1774436969252,
				grade: 3,
				stability: 2.81227189,
				difficulty: 9.25531821,
				scheduledDays: 9,
				due: 1775214569252,
				reps: 5,
				lapses: 2,
				recallThreeDaysLater: 0.8954994
			},
			{
				at: 1774586534661,
				grade: 4,
				stability: 6.04829539,
				difficulty: 8.99170862,
				scheduledDays: 20,
				due: 1776314534661,
				reps: 6,
				lapses: 2,
				recallThreeDaysLater: 0.94072572
			},
			{
				at: 1774787838268,
				grade: 4,
				stability: 9.80834105,
				difficulty: 8.640013,
				scheduledDays: 33,
				due: 1777639038268,
				reps: 7,
				lapses: 2,
				recallThreeDaysLater: 0.96036786
			},
			{
				at: 1778250381037,
				grade: 3,
				stability: 29.47476235,
				difficulty: 8.62660136,
				scheduledDays: 98,
				due: 1786717581037,
				reps: 8,
				lapses: 2,
				recallThreeDaysLater: 0.98544081
			},
			{
				at: 1787266948527,
				grade: 2,
				stability: 57.19898718,
				difficulty: 9.07350235,
				scheduledDays: 180,
				due: 1802818948527,
				reps: 9,
				lapses: 2,
				recallThreeDaysLater: 0.99229831
			},
			{
				at: 1803600551945,
				grade: 4,
				stability: 175.32178255,
				difficulty: 8.74913838,
				scheduledDays: 180,
				due: 1819152551945,
				reps: 10,
				lapses: 2,
				recallThreeDaysLater: 0.99743802
			},
			{
				at: 1819599148131,
				grade: 3,
				stability: 268.71920861,
				difficulty: 8.73561761,
				scheduledDays: 180,
				due: 1835151148131,
				reps: 11,
				lapses: 2,
				recallThreeDaysLater: 0.99832291
			},
			{
				at: 1819785679310,
				grade: 1,
				stability: 4.36631066,
				difficulty: 9.56963448,
				scheduledDays: 14,
				due: 1820995279310,
				reps: 12,
				lapses: 3,
				recallThreeDaysLater: 0.92366374
			},
			{
				at: 1821625560751,
				grade: 1,
				stability: 1.05768877,
				difficulty: 9.84377015,
				scheduledDays: 4,
				due: 1821971160751,
				reps: 13,
				lapses: 4,
				recallThreeDaysLater: 0.81459105
			},
			{
				at: 1822777065665,
				grade: 2,
				stability: 2.46662961,
				difficulty: 9.88151572,
				scheduledDays: 8,
				due: 1823468265665,
				reps: 14,
				lapses: 4,
				recallThreeDaysLater: 0.88599704
			}
		]
	},
	{
		retention: 0.95,
		maxIntervalDays: 180,
		steps: [
			{
				at: 1772362800000,
				grade: 4,
				stability: 8.2956,
				difficulty: 1,
				scheduledDays: 4,
				due: 1772708400000,
				reps: 1,
				lapses: 0,
				recallThreeDaysLater: 0.95428521
			},
			{
				at: 1772810765255,
				grade: 2,
				stability: 21.18839388,
				difficulty: 4.01060897,
				scheduledDays: 9,
				due: 1773588365255,
				reps: 2,
				lapses: 0,
				recallThreeDaysLater: 0.98015679
			},
			{
				at: 1774390876240,
				grade: 1,
				stability: 1.98650104,
				difficulty: 8.01655626,
				scheduledDays: 1,
				due: 1774477276240,
				reps: 3,
				lapses: 1,
				recallThreeDaysLater: 0.86928406
			},
			{
				at: 1774843225743,
				grade: 2,
				stability: 5.38563742,
				difficulty: 8.66852599,
				scheduledDays: 2,
				due: 1775016025743,
				reps: 4,
				lapses: 1,
				recallThreeDaysLater: 0.93501811
			},
			{
				at: 1775031899816,
				grade: 3,
				stability: 7.7238876,
				difficulty: 8.65508583,
				scheduledDays: 4,
				due: 1775377499816,
				reps: 5,
				lapses: 1,
				recallThreeDaysLater: 0.95146583
			},
			{
				at: 1775287951372,
				grade: 2,
				stability: 9.70850025,
				difficulty: 9.09241167,
				scheduledDays: 4,
				due: 1775633551372,
				reps: 6,
				lapses: 1,
				recallThreeDaysLater: 0.96001703
			},
			{
				at: 1776336278093,
				grade: 4,
				stability: 24.54161515,
				difficulty: 8.77436631,
				scheduledDays: 10,
				due: 1777200278093,
				reps: 7,
				lapses: 1,
				recallThreeDaysLater: 0.98269833
			},
			{
				at: 1776492627330,
				grade: 3,
				stability: 26.5052421,
				difficulty: 8.76082031,
				scheduledDays: 11,
				due: 1777443027330,
				reps: 8,
				lapses: 1,
				recallThreeDaysLater: 0.98390522
			},
			{
				at: 1776524049013,
				grade: 4,
				stability: 26.5052421,
				difficulty: 8.33197257,
				scheduledDays: 13,
				due: 1777647249013,
				reps: 9,
				lapses: 1,
				recallThreeDaysLater: 0.98390522
			},
			{
				at: 1776626471193,
				grade: 4,
				stability: 28.72794047,
				difficulty: 7.7598239,
				scheduledDays: 13,
				due: 1777749671193,
				reps: 10,
				lapses: 1,
				recallThreeDaysLater: 0.9850829
			},
			{
				at: 1776834511517,
				grade: 1,
				stability: 1.92988252,
				difficulty: 9.24889772,
				scheduledDays: 1,
				due: 1776920911517,
				reps: 11,
				lapses: 2,
				recallThreeDaysLater: 0.86696031
			},
			{
				at: 1777379164116,
				grade: 2,
				stability: 3.9071526,
				difficulty: 9.48661168,
				scheduledDays: 2,
				due: 1777551964116,
				reps: 12,
				lapses: 2,
				recallThreeDaysLater: 0.917105
			},
			{
				at: 1777664288665,
				grade: 4,
				stability: 7.82147015,
				difficulty: 9.30028959,
				scheduledDays: 4,
				due: 1778009888665,
				reps: 13,
				lapses: 2,
				recallThreeDaysLater: 0.95197162
			},
			{
				at: 1778379914317,
				grade: 2,
				stability: 11.19632513,
				difficulty: 9.52072799,
				scheduledDays: 5,
				due: 1778811914317,
				reps: 14,
				lapses: 2,
				recallThreeDaysLater: 0.96467412
			}
		]
	},
	{
		retention: 0.9,
		maxIntervalDays: 30,
		steps: [
			{
				at: 1772366400000,
				grade: 2,
				stability: 1.2931,
				difficulty: 5.11217071,
				scheduledDays: 2,
				due: 1772539200000,
				reps: 1,
				lapses: 0,
				recallThreeDaysLater: 0.83284941
			},
			{
				at: 1772821851945,
				grade: 1,
				stability: 0.4660882,
				difficulty: 8.37863212,
				scheduledDays: 1,
				due: 1772908251945,
				reps: 2,
				lapses: 1,
				recallThreeDaysLater: 0.73584017
			},
			{
				at: 1772849971404,
				grade: 2,
				stability: 1.20421222,
				difficulty: 8.90888882,
				scheduledDays: 2,
				due: 1773022771404,
				reps: 3,
				lapses: 1,
				recallThreeDaysLater: 0.8264528
			},
			{
				at: 1773073587878,
				grade: 2,
				stability: 2.31642225,
				difficulty: 9.26089792,
				scheduledDays: 2,
				due: 1773246387878,
				reps: 4,
				lapses: 1,
				recallThreeDaysLater: 0.88127452
			},
			{
				at: 1773696956676,
				grade: 1,
				stability: 0.65716777,
				difficulty: 9.74229054,
				scheduledDays: 1,
				due: 1773783356676,
				reps: 5,
				lapses: 2,
				recallThreeDaysLater: 0.76937344
			},
			{
				at: 1774315806987,
				grade: 4,
				stability: 3.85710396,
				difficulty: 9.64140442,
				scheduledDays: 4,
				due: 1774661406987,
				reps: 6,
				lapses: 2,
				recallThreeDaysLater: 0.91631946
			},
			{
				at: 1774468065136,
				grade: 1,
				stability: 0.70362567,
				difficulty: 9.86736045,
				scheduledDays: 1,
				due: 1774554465136,
				reps: 7,
				lapses: 3,
				recallThreeDaysLater: 0.77598349
			},
			{
				at: 1774650691560,
				grade: 2,
				stability: 1.22976049,
				difficulty: 9.89717606,
				scheduledDays: 2,
				due: 1774823491560,
				reps: 8,
				lapses: 3,
				recallThreeDaysLater: 0.82834738
			},
			{
				at: 1774694750741,
				grade: 4,
				stability: 2.36625224,
				difficulty: 9.84804546,
				scheduledDays: 4,
				due: 1775040350741,
				reps: 9,
				lapses: 3,
				recallThreeDaysLater: 0.88288635
			},
			{
				at: 1775491214704,
				grade: 1,
				stability: 0.68844629,
				difficulty: 9.93528195,
				scheduledDays: 1,
				due: 1775577614704,
				reps: 10,
				lapses: 4,
				recallThreeDaysLater: 0.77387613
			},
			{
				at: 1775644246900,
				grade: 1,
				stability: 0.25916771,
				difficulty: 9.96395598,
				scheduledDays: 1,
				due: 1775730646900,
				reps: 11,
				lapses: 5,
				recallThreeDaysLater: 0.67869666
			},
			{
				at: 1775809318142,
				grade: 4,
				stability: 1.28941783,
				difficulty: 9.93714012,
				scheduledDays: 4,
				due: 1776154918142,
				reps: 12,
				lapses: 5,
				recallThreeDaysLater: 0.83259496
			},
			{
				at: 1776697854323,
				grade: 4,
				stability: 5.32214655,
				difficulty: 9.90136365,
				scheduledDays: 5,
				due: 1777129854323,
				reps: 13,
				lapses: 5,
				recallThreeDaysLater: 0.93441207
			},
			{
				at: 1777161253267,
				grade: 4,
				stability: 9.59155536,
				difficulty: 9.85363235,
				scheduledDays: 10,
				due: 1778025253267,
				reps: 14,
				lapses: 5,
				recallThreeDaysLater: 0.95959807
			}
		]
	},
	{
		retention: 0.9,
		maxIntervalDays: 36500,
		steps: [
			{
				at: 1772370000000,
				grade: 4,
				stability: 8.2956,
				difficulty: 1,
				scheduledDays: 8,
				due: 1773061200000,
				reps: 1,
				lapses: 0,
				recallThreeDaysLater: 0.95428521
			},
			{
				at: 1772485423368,
				grade: 1,
				stability: 1.21617837,
				difficulty: 7.02698957,
				scheduledDays: 1,
				due: 1772571823368,
				reps: 2,
				lapses: 1,
				recallThreeDaysLater: 0.82734604
			},
			{
				at: 1772535615625,
				grade: 2,
				stability: 2.52962721,
				difficulty: 8.01160551,
				scheduledDays: 3,
				due: 1772794815625,
				reps: 3,
				lapses: 1,
				recallThreeDaysLater: 0.88786208
			},
			{
				at: 1772559029982,
				grade: 2,
				stability: 2.52962721,
				difficulty: 8.66523945,
				scheduledDays: 3,
				due: 1772818229982,
				reps: 4,
				lapses: 1,
				recallThreeDaysLater: 0.88786208
			},
			{
				at: 1773260942651,
				grade: 2,
				stability: 5.86230062,
				difficulty: 9.09915211,
				scheduledDays: 6,
				due: 1773779342651,
				reps: 5,
				lapses: 1,
				recallThreeDaysLater: 0.93922892
			},
			{
				at: 1773501700666,
				grade: 2,
				stability: 7.47095023,
				difficulty: 9.38720356,
				scheduledDays: 7,
				due: 1774106500666,
				reps: 6,
				lapses: 1,
				recallThreeDaysLater: 0.95010336
			},
			{
				at: 1774476183840,
				grade: 4,
				stability: 18.7939142,
				difficulty: 9.16766391,
				scheduledDays: 19,
				due: 1776117783840,
				reps: 7,
				lapses: 1,
				recallThreeDaysLater: 0.97783051
			},
			{
				at: 1774536658344,
				grade: 1,
				stability: 1.56352342,
				difficulty: 9.71164516,
				scheduledDays: 2,
				due: 1774709458344,
				reps: 8,
				lapses: 2,
				recallThreeDaysLater: 0.84944968
			},
			{
				at: 1774653136642,
				grade: 2,
				stability: 1.99674733,
				difficulty: 9.79380498,
				scheduledDays: 2,
				due: 1774825936642,
				reps: 9,
				lapses: 2,
				recallThreeDaysLater: 0.86969533
			},
			{
				at: 1774767482011,
				grade: 1,
				stability: 0.50871568,
				difficulty: 9.91745347,
				scheduledDays: 1,
				due: 1774853882011,
				reps: 10,
				lapses: 3,
				recallThreeDaysLater: 0.74440882
			},
			{
				at: 1774943269300,
				grade: 3,
				stability: 1.261381,
				difficulty: 9.90276439,
				scheduledDays: 3,
				due: 1775202469300,
				reps: 11,
				lapses: 3,
				recallThreeDaysLater: 0.83062859
			},
			{
				at: 1775035470047,
				grade: 3,
				stability: 1.86639232,
				difficulty: 9.88808999,
				scheduledDays: 3,
				due: 1775294670047,
				reps: 12,
				lapses: 3,
				recallThreeDaysLater: 0.86424654
			},
			{
				at: 1775276146887,
				grade: 3,
				stability: 3.2542654,
				difficulty: 9.87343027,
				scheduledDays: 4,
				due: 1775621746887,
				reps: 13,
				lapses: 3,
				recallThreeDaysLater: 0.90549109
			},
			{
				at: 1775310341708,
				grade: 1,
				stability: 0.59709152,
				difficulty: 9.94362576,
				scheduledDays: 1,
				due: 1775396741708,
				reps: 14,
				lapses: 4,
				recallThreeDaysLater: 0.76005421
			}
		]
	},
	{
		retention: 0.85,
		maxIntervalDays: 60,
		steps: [
			{
				at: 1772373600000,
				grade: 1,
				stability: 0.212,
				difficulty: 6.4133,
				scheduledDays: 1,
				due: 1772460000000,
				reps: 1,
				lapses: 0,
				recallThreeDaysLater: 0.65950321
			},
			{
				at: 1772726651103,
				grade: 3,
				stability: 2.99390888,
				difficulty: 6.40211507,
				scheduledDays: 6,
				due: 1773245051103,
				reps: 2,
				lapses: 0,
				recallThreeDaysLater: 0.89986031
			},
			{
				at: 1772949198532,
				grade: 4,
				stability: 14.5816663,
				difficulty: 5.18509795,
				scheduledDays: 28,
				due: 1775368398532,
				reps: 3,
				lapses: 0,
				recallThreeDaysLater: 0.97206602
			},
			{
				at: 1775723290896,
				grade: 1,
				stability: 1.85434956,
				difficulty: 8.40260281,
				scheduledDays: 4,
				due: 1776068890896,
				reps: 4,
				lapses: 1,
				recallThreeDaysLater: 0.86371827
			},
			{
				at: 1775940340594,
				grade: 2,
				stability: 3.33985872,
				difficulty: 8.92480168,
				scheduledDays: 6,
				due: 1776458740594,
				reps: 5,
				lapses: 1,
				recallThreeDaysLater: 0.90720183
			},
			{
				at: 1775974416960,
				grade: 3,
				stability: 4.49953542,
				difficulty: 8.91110525,
				scheduledDays: 9,
				due: 1776752016960,
				reps: 6,
				lapses: 1,
				recallThreeDaysLater: 0.92537281
			},
			{
				at: 1776097241734,
				grade: 3,
				stability: 5.64678784,
				difficulty: 8.89742251,
				scheduledDays: 11,
				due: 1777047641734,
				reps: 7,
				lapses: 1,
				recallThreeDaysLater: 0.93739575
			},
			{
				at: 1777513905561,
				grade: 4,
				stability: 23.435072,
				difficulty: 8.51422086,
				scheduledDays: 45,
				due: 1781401905561,
				reps: 8,
				lapses: 1,
				recallThreeDaysLater: 0.98193487
			},
			{
				at: 1777637504886,
				grade: 1,
				stability: 1.73077839,
				difficulty: 9.49686287,
				scheduledDays: 3,
				due: 1777896704886,
				reps: 9,
				lapses: 2,
				recallThreeDaysLater: 0.85802928
			},
			{
				at: 1777789724778,
				grade: 1,
				stability: 0.46834498,
				difficulty: 9.81985061,
				scheduledDays: 1,
				due: 1777876124778,
				reps: 10,
				lapses: 3,
				recallThreeDaysLater: 0.73631326
			},
			{
				at: 1777877295363,
				grade: 3,
				stability: 1.02156572,
				difficulty: 9.80525913,
				scheduledDays: 3,
				due: 1778136495363,
				reps: 11,
				lapses: 3,
				recallThreeDaysLater: 0.81137239
			},
			{
				at: 1778574596812,
				grade: 4,
				stability: 4.7690965,
				difficulty: 9.72541417,
				scheduledDays: 9,
				due: 1779352196812,
				reps: 12,
				lapses: 3,
				recallThreeDaysLater: 0.92860257
			},
			{
				at: 1778723229798,
				grade: 1,
				stability: 0.82221909,
				difficulty: 9.89497387,
				scheduledDays: 2,
				due: 1778896029798,
				reps: 13,
				lapses: 4,
				recallThreeDaysLater: 0.79093192
			},
			{
				at: 1779685106192,
				grade: 2,
				stability: 1.94464574,
				difficulty: 9.91550713,
				scheduledDays: 4,
				due: 1780030706192,
				reps: 14,
				lapses: 4,
				recallThreeDaysLater: 0.86757473
			}
		]
	}
];
