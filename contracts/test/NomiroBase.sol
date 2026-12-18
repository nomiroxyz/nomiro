// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@oz/token/ERC20/IERC20.sol";
import {PoseidonT3} from "poseidon/PoseidonT3.sol";
import {PoseidonT4} from "poseidon/PoseidonT4.sol";
import {IPrivacyPool} from "interfaces/IPrivacyPool.sol";
import {ProofLib} from "contracts/lib/ProofLib.sol";
import {PrivacyPoolComplex} from "contracts/implementations/PrivacyPoolComplex.sol";
import {WithdrawalVerifier} from "contracts/verifiers/WithdrawalVerifier.sol";
import {CommitmentVerifier} from "contracts/verifiers/CommitmentVerifier.sol";
import {NomiroVault} from "../src/NomiroVault.sol";
import {NomiroFlows} from "../src/NomiroFlows.sol";
import {NomiroFeeRouter} from "../src/NomiroFeeRouter.sol";
import {NomiroTimelock} from "../src/NomiroTimelock.sol";
import {IMorpho, IOracleFactory, MarketParams, Signature} from "../src/interfaces/IMorpho.sol";

interface IMorphoAdmin {
  function enableIrm(address irm) external;
  function enableLltv(uint256 lltv) external;
  function createMarket(MarketParams memory marketParams) external;
  function supply(MarketParams memory m, uint256 assets, uint256 shares, address onBehalf, bytes memory data)
    external
    returns (uint256, uint256);
  function liquidate(MarketParams memory m, address borrower, uint256 seized, uint256 repaidShares, bytes memory data)
    external
    returns (uint256, uint256);
  function setAuthorization(address authorized, bool on) external;
}

/// @dev Deployment in the order the owner uses, note bookkeeping, and real proofs through scripts/prove.mjs.
abstract contract NomiroBase is Test {
  uint256 internal constant FIELD = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
  IMorpho internal constant MORPHO = IMorpho(0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010);
  address internal constant IRM = 0x2BD3d5965B26B51814AC95127B2b80dD6CcC0fa1;
  bytes32 internal constant AUTH_TYPEHASH =
    keccak256("Authorization(address authorizer,address authorized,bool isAuthorized,uint256 nonce,uint256 deadline)");

  struct Note {
    address asset;
    uint256 value;
    uint256 label;
    uint256 nullifier;
    uint256 secret;
  }

  NomiroTimelock internal timelock;
  NomiroFeeRouter internal router;
  NomiroVault internal vault;
  NomiroFlows internal flows;
  address internal owner = makeAddr("owner");
  address internal publisher = makeAddr("publisher");
  address internal treasury = makeAddr("treasury");
  address internal relayer = makeAddr("relayer");

  mapping(address => uint256[]) internal leaves;
  uint256[] internal labels;
  uint256 internal salt;

  function _deploy(address wv, address cv, address usdg, address[] memory assets_, uint256[] memory caps, uint256[] memory mins, address factory, bytes32[] memory ids)
    internal
  {
    timelock = new NomiroTimelock(owner);
    router = new NomiroFeeRouter(IERC20(usdg), treasury, address(timelock));
    uint256 n = vm.getNonce(address(this));
    address vaultAt = vm.computeCreateAddress(address(this), n + assets_.length);
    address flowsAt = vm.computeCreateAddress(address(this), n + assets_.length + 1);
    IPrivacyPool[] memory pools = new IPrivacyPool[](assets_.length);
    for (uint256 i; i < assets_.length; ++i) pools[i] = new PrivacyPoolComplex(vaultAt, wv, cv, assets_[i]);
    vault = new NomiroVault(address(timelock), flowsAt, publisher, wv, cv, pools, caps, mins);
    flows = new NomiroFlows(vault, MORPHO, IERC20(usdg), address(router), 10, IRM, IOracleFactory(factory), ids);
    assertEq(address(vault), vaultAt);
    assertEq(address(flows), flowsAt);
  }

  // ------------------------------------------------------------------ notes

  function _secret(string memory tag) internal returns (uint256) {
    return uint256(keccak256(abi.encode(tag, ++salt))) % FIELD;
  }

  function _blank(address asset) internal returns (Note memory n) {
    n.asset = asset;
    n.nullifier = _secret("nullifier");
    n.secret = _secret("secret");
  }

  function _pre(Note memory n) internal pure returns (uint256) {
    return PoseidonT3.hash([n.nullifier, n.secret]);
  }

  function _commit(Note memory n) internal pure returns (uint256) {
    return PoseidonT4.hash([n.value, n.label, _pre(n)]);
  }

  function _pool(address asset) internal view returns (IPrivacyPool) {
    return vault.poolOf(asset);
  }

  function _labelNow(address asset) internal view returns (uint256) {
    return uint256(keccak256(abi.encodePacked(_pool(asset).SCOPE(), _pool(asset).nonce()))) % FIELD;
  }

  function _deposit(address who, address asset, uint256 value) internal returns (Note memory n) {
    n = _blank(asset);
    n.value = value;
    vm.startPrank(who);
    IERC20(asset).approve(address(vault), value);
    (n.label,) = vault.deposit(asset, value, _pre(n));
    vm.stopPrank();
    assertEq(n.label, _labelNow(asset));
    leaves[asset].push(_commit(n));
  }

  /// @dev Records a note a flow created, so later proofs include it.
  function _track(Note memory n, uint256 value) internal {
    n.value = value;
    n.label = _labelNow(n.asset);
    leaves[n.asset].push(_commit(n));
  }

  function _approve(Note memory n) internal {
    if (vault.lastPublishedAt() != 0) vm.warp(vm.getBlockTimestamp() + 10 minutes);
    NomiroVault.Entry[] memory e = new NomiroVault.Entry[](1);
    e[0] = NomiroVault.Entry(n.asset, n.label);
    vm.prank(publisher);
    vault.publish(e);
    labels.push(n.label);
  }

  // ----------------------------------------------------------------- proofs

  function _list(uint256[] memory a) private pure returns (string memory s) {
    s = "[";
    for (uint256 i; i < a.length; ++i) s = string.concat(s, i == 0 ? '"' : ',"', vm.toString(a[i]), '"');
    s = string.concat(s, "]");
  }

  function _kv(string memory k, uint256 v) private pure returns (string memory) {
    return string.concat('"', k, '":"', vm.toString(v), '",');
  }

  function _prove(string memory kind, string memory json) private returns (uint256[] memory w) {
    string[] memory c = new string[](4);
    c[0] = "node";
    c[1] = "../scripts/prove.mjs";
    c[2] = kind;
    c[3] = json;
    bytes memory out = vm.ffi(c);
    w = new uint256[](out.length / 32);
    for (uint256 i; i < w.length; ++i) {
      uint256 x;
      assembly {
        x := mload(add(add(out, 32), mul(i, 32)))
      }
      w[i] = x;
    }
  }

  /// @return p proven withdrawal, change the part of the note that stays private
  function _withdraw(Note memory n, uint256 amount, bytes memory data) internal returns (NomiroFlows.Proven memory p, Note memory change) {
    return _withdrawTo(n, amount, address(flows), data);
  }

  function _withdrawTo(Note memory n, uint256 amount, address processor, bytes memory data)
    internal
    returns (NomiroFlows.Proven memory p, Note memory change)
  {
    p.withdrawal = IPrivacyPool.Withdrawal(processor, data);
    change = _blank(n.asset);
    change.value = n.value - amount;
    change.label = n.label;
    uint256 context = uint256(keccak256(abi.encode(p.withdrawal, _pool(n.asset).SCOPE()))) % FIELD;
    string memory j = string.concat("{", _kv("withdrawn", amount), _kv("context", context), _kv("label", n.label), _kv("value", n.value));
    j = string.concat(j, _kv("nullifier", n.nullifier), _kv("secret", n.secret), _kv("newNullifier", change.nullifier), _kv("newSecret", change.secret));
    j = string.concat(j, _kv("commitment", _commit(n)), '"stateLeaves":', _list(leaves[n.asset]), ',"labels":', _list(labels), "}");
    uint256[] memory w = _prove("withdraw", j);
    p.proof.pA = [w[0], w[1]];
    p.proof.pB = [[w[2], w[3]], [w[4], w[5]]];
    p.proof.pC = [w[6], w[7]];
    for (uint256 i; i < 8; ++i) p.proof.pubSignals[i] = w[8 + i];
    assertEq(p.proof.pubSignals[0], _commit(change), "change commitment");
  }

  function _exitProof(Note memory n) internal returns (ProofLib.RagequitProof memory p) {
    uint256[] memory w = _prove(
      "commitment",
      string.concat("{", _kv("value", n.value), _kv("label", n.label), _kv("nullifier", n.nullifier), '"secret":"', vm.toString(n.secret), '"}')
    );
    p.pA = [w[0], w[1]];
    p.pB = [[w[2], w[3]], [w[4], w[5]]];
    p.pC = [w[6], w[7]];
    for (uint256 i; i < 4; ++i) p.pubSignals[i] = w[8 + i];
  }

  // ------------------------------------------------------------- signatures

  function _intent(uint256 pk, string memory action, bytes memory data, uint256 nullifierHash) internal view returns (bytes memory) {
    bytes32 s = keccak256(abi.encode(flows.INTENT_TYPEHASH(), keccak256(bytes(action)), keccak256(data), nullifierHash));
    (uint8 v, bytes32 r, bytes32 ss) = vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", flows.domainSeparator(), s)));
    return abi.encodePacked(r, ss, v);
  }

  function _auth(uint256 pk, bool on, uint256 nonce, uint256 deadline) internal view returns (Signature memory s) {
    bytes32 h = keccak256(abi.encode(AUTH_TYPEHASH, vm.addr(pk), address(flows), on, nonce, deadline));
    (s.v, s.r, s.s) = vm.sign(pk, keccak256(abi.encodePacked("\x19\x01", MORPHO.DOMAIN_SEPARATOR(), h)));
  }

  function _nonce(uint256 pk) internal view returns (uint256) {
    return MORPHO.nonce(vm.addr(pk));
  }

  function _session(uint256 pk, uint256 deadline) internal view returns (NomiroFlows.Session memory s) {
    uint256 n = _nonce(pk);
    s.grant = _auth(pk, true, n, deadline);
    s.revoke = _auth(pk, false, n + 1, deadline);
  }

  function _flowsEmpty(address asset) internal view {
    assertEq(IERC20(asset).balanceOf(address(flows)), 0, "flows holds a balance");
    assertEq(IERC20(asset).balanceOf(address(vault)), 0, "vault holds a balance");
  }
}
