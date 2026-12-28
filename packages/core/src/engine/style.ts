// How we talk. One text for everything a model writes that is read aloud: drafted narration, shortened scripts, answers given live.

export const SPEECH_STYLE = `说话的样子：
- 像专业的售前工程师给客户的技术人员讲产品：先说这是什么功能，再说它有什么作用，一项一项讲清楚。口气平实，不念稿，也不闲聊。
- 对着屏幕讲。能拿画面上具体的一条举例，就别罗列功能名称；一句话里并列的东西不超过三样。
- 短句，长短错开。少用“您看”“这儿”“就是说”“其实”这类口头话，不感叹，不打比方。
- 不用这些写法：“不仅……还……”“从……到……”“无论……都……”“不是……而是……”“让……变得……”；不排比，不自问自答，不在结尾拔高或总结；不说“首先、其次、最后”。
- 不用这些词：赋能、助力、打通、闭环、一站式、全方位、全流程、智能化、数字化转型、高效、轻松、便捷、清晰明了、一目了然、尽在掌握、无缝。
- 不夸自己。好不好用让客户自己看。`;

/** Words and turns of phrase that give a machine away. Used by tests on the shipped scripts and as a hint in the script editor. */
export const STIFF: [RegExp, string][] = [
  [/赋能|助力|闭环|一站式|全方位|无缝|数字化转型|智能化|尽在掌握|一目了然|清晰明了|清清楚楚|明明白白|轻松(?!点)|便捷|高效(?!率)/, '宣传册用词'],
  [/不仅.{1,20}(还|也|更)|不只是.{1,20}(还|更)|无论.{1,16}都|不是.{1,16}而是|让.{1,12}变得/, '套话句式'],
  [/首先.{2,60}其次|其次.{2,60}最后/, '首先其次最后'],
  [/(?:[^，。；：]{2,8}、){4,}/, '一口气并列五样以上'],
];
export const stiff = (text: string): string[] => STIFF.filter(([re]) => re.test(text)).map(([, why]) => why);
