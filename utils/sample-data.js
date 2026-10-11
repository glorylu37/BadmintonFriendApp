const DEFAULT_PROFILE = { nickname: '羽球新人', region: '武汉', availability: '周末晚上', level: '待测评', tags: ['等待首次测评'], displayVideoPublic: false }
const FRIENDS = [
  { id: '1', nickname: '小林同学', avatarText: '小', region: '洪山区', availability: '周六晚', level: '入门至初级', tags: ['高远球稳定', '步法待提升'] },
  { id: '2', nickname: '阿杰', avatarText: '阿', region: '武昌区', availability: '周日上午', level: '初级', tags: ['双打默契', '网前积极'] },
  { id: '3', nickname: 'Momo', avatarText: 'M', region: '光谷', availability: '工作日 19:00 后', level: '入门水平', tags: ['想练高远球', '新手友好'] }
]
const BANNERS = [{ id: 'local-1', title: '同校约球，轻松找到搭子', description: '按水平、地区和时间发现合适球友' }, { id: 'local-2', title: '完成自测，记录动作进步', description: '演示指标与真实姿态数据明确区分' }]
const MATCHES = [{ title: '周六晚双打', place: '学校体育馆', level: '入门至初级', time: '19:00 - 21:00' }, { title: '周日晨练', place: '大学城羽毛球馆', level: '初级', time: '09:00 - 11:00' }]
module.exports = { DEFAULT_PROFILE, FRIENDS, BANNERS, MATCHES }
