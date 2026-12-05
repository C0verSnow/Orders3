# Issue #59：已有持仓时仅允许同币种开仓并取消不同币种开仓单

关联 [Issue #59](https://github.com/C0verSnow/Orders3/issues/59)。

## 需求整理

在执行开仓流程（手动开仓 `manual` 与定时开仓 `scheduled`）前，先检查 Gate 账户当前是否存在真实持仓（`size !== '0'`）：

1. **无持仓**：账户没有任何持仓时，所有来源预测合约按原逻辑正常开仓。
2. **已有 ≥ 1 个持仓**：
   - **同币种允许重复开仓**：若来源合约属于当前已持仓币种（例如已持有 `BTC_USDT`），该币种的开仓信号保留并按原规则执行（仍受参数匹配、7 天同向入仓限制等规则约束）。
   - **不同币种跳过开仓并取消挂单**：若来源合约不属于当前已持仓币种（例如持有 `BTC_USDT` 时收到 `ETH_USDT`、`SOL_USDT`、`HYPE_USDT`），跳过新开仓创建（记录 `skipped：已有持仓，跳过不同币种开仓`），并撤销交易所上对应不同币种的未激活开仓挂单（`reduce_only === false && original_status === 1`）。
3. **保护范围与失败安全**：
   - `reduce_only === true` 的平仓保护单与 `original_status === 2` 的已激活追踪单不会被撤销或阻断。
   - 持仓查询在任何 `stop` / `create` 写操作前完成；若持仓查询失败，整批中止且不提交任何写请求。
   - `source-cleanup`（来源刷新后的旧单清理）保持原有只读/清理边界，不创建新单，也不额外触发开仓持仓过滤。

## 实现变更

- `apps/server/src/services/trading.ts`：在 `reconcile` 中（非 `source-cleanup` 且存在目标开仓单时）读取 `gate.positions()`，提取当前持仓合约集合 `heldContracts`（通过 `contractName` 标准化），当 `heldContracts.size > 0` 时过滤 `desired` 并对不同币种返回 `skipped` 结果，同时交由既有 `stops` 逻辑撤销不同币种状态 1 开仓挂单。
- `apps/web/src/messages.ts`：补充 `已有持仓，跳过不同币种开仓` 的英文翻译。
- `tests/node/issue-59.test.ts`：覆盖无持仓正常开仓、单持仓（BTC 允许开仓、ETH/SOL/HYPE 跳过并撤单、保护单与已激活单保留）、多持仓过滤、零张数持仓忽略、持仓查询失败中止写操作，以及定时开仓调度集成场景。
