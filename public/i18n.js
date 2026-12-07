// Language switch (中文 / English). UI strings are written inline as L('中文', 'English');
// messages from the server are Chinese and get translated here on the way to the screen.

const KEY = 'cb_lang';

function initialLang() {
  try {
    const saved = localStorage.getItem(KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch { /* storage unavailable */ }
  return 'zh';
}

export let lang = initialLang();

export function setLang(next) {
  lang = next === 'en' ? 'en' : 'zh';
  try { localStorage.setItem(KEY, lang); } catch { /* storage unavailable */ }
  document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
}
document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';

/** Pick the string for the current language. */
export const L = (zh, en) => (lang === 'en' ? en : zh);

// ---------- server messages ----------

const LABELS = {
  出发地: 'Departure', 目的地: 'Destination', 价格: 'Price', 备注: 'Notes', 昵称: 'Nickname',
  电话: 'Phone', 微信号: 'WeChat ID', 简介: 'Bio', 车型: 'Car model', 颜色: 'Colour',
  可载乘客数: 'Passenger seats', 车牌号: 'Licence plate', 留言: 'Message', 人数: 'Number of people',
  空座数: 'Free seats', 雪场名称: 'Resort name', 违约经过: 'What happened', 申诉理由: 'Appeal reason',
};
const label = (s) => LABELS[s] || s;

const MESSAGES = {
  不支持这个城市: 'This city is not supported',
  不能删除你自己的管理员账号: "You can't delete your own admin account",
  不能拉黑你自己: "You can't blacklist yourself",
  不能申请自己的帖子: "You can't request your own post",
  举报不存在: 'Report not found',
  '以车主身份发布前，请先在「我的资料」里添加车辆信息': 'Add your car in My Profile before posting as a driver',
  你已经申请过了: 'You have already sent a request',
  '你的账号因多次违约已被拉入黑名单，只能浏览': 'Your account is blacklisted for repeated no-shows. You can only browse.',
  '你还有进行中的车主帖子，请先关闭它们再删除车辆': 'You still have open driver posts. Close them before deleting your car.',
  出发时间不能早于现在: "Departure time can't be in the past",
  '出发时间不能超过 180 天以后': 'Departure must be within 180 days',
  '出发时间已经过了，请先编辑时间，或者用「再发一次」': 'The departure time has passed. Edit the time first, or use "Post again".',
  剩余座位不够了: 'Not enough seats left',
  '只支持 PNG / JPG / WebP / GIF 图片': 'Only PNG / JPG / WebP / GIF images are supported',
  只有发帖人可以操作: 'Only the poster can do this',
  只能举报和你确认过拼车的人: 'You can only report people you had a confirmed ride with',
  只能修改自己的帖子: 'You can only change your own posts',
  只能取消自己的申请: 'You can only cancel your own requests',
  '图片不能超过 2MB': 'Image must be under 2 MB',
  图片太大了: 'Images are too large',
  图片是空的: 'The image is empty',
  密码太长了: 'Password is too long',
  '密码至少 8 位': 'Password must be at least 8 characters',
  对方已经婉拒了你的申请: 'Your request was declined',
  对方确认后才能查看联系方式: 'Contact info is visible after the other side confirms',
  已经满座了: 'This ride is full',
  '已经超过举报期限（出发后 3 天内）': 'The report window has closed (3 days after departure)',
  帖子不存在或已删除: 'Post not found or deleted',
  '截图只支持 PNG / JPG / WebP / GIF': 'Screenshots must be PNG / JPG / WebP / GIF',
  接口不存在: 'Not found',
  提交的内容格式不对: 'Invalid submission',
  操作不对: 'Invalid action',
  文件不存在: 'File not found',
  '每张截图不能超过 5MB': 'Each screenshot must be under 5 MB',
  没有二维码: 'No QR code',
  没有找到这次确认过的拼车: "Couldn't find this confirmed ride",
  没有选中任何项: 'Nothing selected',
  状态不对: 'Invalid status',
  用户不存在: 'User not found',
  '申诉期（2 天）已经过了': 'The 2-day appeal window has passed',
  申请不存在: 'Request not found',
  电话格式不对: 'Invalid phone number',
  '行程还没到出发时间，出发时间过了之后才能举报': "This trip hasn't departed yet. You can report once the departure time has passed.",
  '要载人的话，请先在「我的资料」里添加车辆信息': 'To offer a ride, add your car in My Profile first',
  '请先在「我的资料」里填写电话或微信号，方便对方联系你': 'Add a phone number or WeChat ID in My Profile first so others can reach you',
  请先登录: 'Please log in first',
  请填写出发时间: 'Please enter a departure time',
  请求来源不对: 'Request origin not allowed',
  请求格式错误: 'Malformed request',
  '请至少上传一张截图作为证据（短信、微信聊天记录等）': 'Upload at least one screenshot as evidence (texts, WeChat chats, etc.)',
  请选择发布类型: 'Choose driver or passenger',
  请选择城市: 'Please choose a city',
  请选择类别: 'Please choose a category',
  请选择雪场: 'Please choose a resort',
  这个帖子已经关闭或过期了: 'This post is closed or expired',
  '这个行程有确认过的同行人，出发 3 天内不能删除，可以先关闭帖子': "This trip has confirmed riders, so it can't be deleted until 3 days after departure. You can close it instead.",
  这个雪场不在所选城市的列表里: "This resort isn't listed for the chosen city",
  这条举报已经申诉过了: 'This report has already been appealed',
  这条申请已经处理过了: 'This request has already been handled',
  这条申请已经结束了: 'This request is already closed',
  这次拼车你已经举报过了: 'You already reported this ride',
  邮箱或密码不对: 'Wrong email or password',
  邮箱格式不对: 'Invalid email address',
  页面不存在: 'Page not found',
  '服务器出错了，请稍后再试': 'Server error, please try again later',
  '这个邮箱已经注册过了，请直接登录': 'This email is already registered. Please log in.',
  '这个邮箱已经用 Google 登录过，请用 Google 登录': 'This email is used by a Google account. Please sign in with Google.',
};

const PATTERNS = [
  [/^请填写(.+)$/, (m) => `Please fill in: ${label(m[1])}`],
  [/^(.+)最多 (\d+) 个字$/, (m) => `${label(m[1])}: at most ${m[2]} characters`],
  [/^(.+)需要是 (\d+)–(\d+) 之间的整数$/, (m) => `${label(m[1])} must be a whole number from ${m[2]} to ${m[3]}`],
  [/^一次最多删除 (\d+) 项$/, (m) => `You can delete at most ${m[1]} items at once`],
  [/^你的信誉分已扣完，(\d+)月(\d+)日前只能浏览，不能发帖或拼车$/, (m) => `Your credit score is 0. Until ${MONTHS[m[1] - 1]} ${m[2]} you can only browse — no posting or carpooling.`],
  [/^已经确认了 (\d+) 位乘客，空座数不能少于这个数$/, (m) => `${m[1]} passengers are already confirmed; free seats can't be fewer`],
  [/^最多上传 (\d+) 张截图$/, (m) => `Upload at most ${m[1]} screenshots`],
  [/^请求失败（(\d+)）$/, (m) => `Request failed (${m[1]})`],
];

export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Translate a (Chinese) message from the server into the current language. */
export function trMsg(msg) {
  if (lang !== 'en' || !msg) return msg;
  if (MESSAGES[msg]) return MESSAGES[msg];
  for (const [re, fn] of PATTERNS) {
    const m = msg.match(re);
    if (m) return fn(m);
  }
  return msg;
}
