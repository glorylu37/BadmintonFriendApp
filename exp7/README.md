# 实验7：个性化训练建议
在原生 BadmintonFriendApp 中独立运行；所有评测输入为合成数据，不连接真实账号，不宣称执行视频识别。

项目根目录：
- 初版直接调用基线：node exp7/run-eval.js --v1
- 修订版同集评测：node exp7/run-eval.js
- 模块测试：node --test exp7/tests.js
- 网页：node exp7/server.js，打开 http://127.0.0.1:4177

API参数读取项目根目录被Git忽略的 .env，示例参见本目录 .env.example。模型、Prompt、温度、输出预算和置信度阈值集中在config.js。
v1直接将输入交给模型；v2增加程序校验、低可信度降级和结果校验。两版都使用judge.js的统一规则进行评测，不能用不同的判断标准提高分数。

证据保存到父工作区的“实验7成果/运行证据”。JSONL逐样例写入，latest-v1.json和latest-v2.json指向完整评测。接口故障停止后续付费调用；JSON格式修正最多一次。
仅提交实验7新增文件，不混入实验6未提交修改。远程推送另行授权。

