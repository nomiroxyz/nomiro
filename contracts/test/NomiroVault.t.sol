// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IPrivacyPool} from "interfaces/IPrivacyPool.sol";
import {IState} from "interfaces/IState.sol";
import {PrivacyPoolComplex} from "contracts/implementations/PrivacyPoolComplex.sol";
import {NomiroVault} from "../src/NomiroVault.sol";
import {NomiroLocal} from "./NomiroLocal.sol";

contract NomiroVaultTest is NomiroLocal {
  function setUp() public {
    _world(false);
  }

  function _entry(address asset, uint256 label) internal pure returns (NomiroVault.Entry[] memory e) {
    e = new NomiroVault.Entry[](1);
    e[0] = NomiroVault.Entry(asset, label);
  }

  function test_depositRecordsCallerAsExitAddress() public {
    Note memory n = _deposit(alice, address(nvda), 2e18);
    assertEq(_pool(address(nvda)).depositors(n.label), alice);
    assertEq(nvda.balanceOf(address(_pool(address(nvda)))), 2e18);
    _flowsEmpty(address(nvda));
  }

  function test_depositLimits() public {
    vm.startPrank(alice);
    nvda.approve(address(vault), type(uint256).max);
    vm.expectRevert(NomiroVault.BelowMinimum.selector);
    vault.deposit(address(nvda), 0.001e18, 7);
    vm.expectRevert(NomiroVault.CapReached.selector);
    vault.deposit(address(nvda), 40e18 + 1, 7);
    vm.expectRevert(NomiroVault.BadPrecommitment.selector);
    vault.deposit(address(nvda), 1e18, 0);
    vm.expectRevert(NomiroVault.BadPrecommitment.selector);
    vault.deposit(address(nvda), 1e18, FIELD);
    vm.expectRevert(NomiroVault.UnknownAsset.selector);
    vault.deposit(address(oracle), 1e18, 7);
    vault.deposit(address(nvda), 40e18, 7);
    vm.expectRevert(NomiroVault.PrecommitmentUsed.selector);
    vault.deposit(address(usdg), 10e6, 7);
    vm.stopPrank();
  }

  function test_tokenThatDeliversLessIsRefused() public {
    nvda.setTransferFee(100);
    vm.startPrank(alice);
    nvda.approve(address(vault), 1e18);
    vm.expectRevert();
    vault.deposit(address(nvda), 1e18, 7);
    vm.stopPrank();
  }

  function test_onlyFlowsCreatesUncappedNotes() public {
    vm.prank(alice);
    vm.expectRevert(NomiroVault.OnlyFlows.selector);
    vault.depositFromFlows(address(nvda), 1e18, 7, alice, alice);
  }

  function test_publisherCanOnlyAddRealLabelsOnce() public {
    Note memory n = _deposit(alice, address(nvda), 1e18);
    vm.expectRevert(NomiroVault.NothingPublished.selector);
    vault.latestRoot();
    vm.expectRevert(NomiroVault.OnlyPublisher.selector);
    vault.publish(_entry(address(nvda), n.label));
    vm.startPrank(publisher);
    vm.expectRevert(abi.encodeWithSelector(NomiroVault.NotADeposit.selector, 123));
    vault.publish(_entry(address(nvda), 123));
    vm.expectRevert(abi.encodeWithSelector(NomiroVault.NotADeposit.selector, n.label));
    vault.publish(_entry(address(usdg), n.label));
    vm.expectRevert(NomiroVault.BadBatch.selector);
    vault.publish(new NomiroVault.Entry[](0));
    vm.expectRevert(NomiroVault.BadBatch.selector);
    vault.publish(new NomiroVault.Entry[](65));
    vault.publish(_entry(address(nvda), n.label));
    assertTrue(vault.isApproved(n.label));
    assertEq(vault.setSize(), 1);
    assertEq(vault.approvedCount(address(nvda)), 1);
    vm.expectRevert(abi.encodeWithSelector(NomiroVault.TooSoon.selector, vm.getBlockTimestamp() + 10 minutes));
    vault.publish(_entry(address(nvda), n.label));
    vm.warp(vm.getBlockTimestamp() + 10 minutes);
    vm.expectRevert(); // a label is in the set at most once
    vault.publish(_entry(address(nvda), n.label));
    vm.stopPrank();
  }

  function test_publisherHoldsNoPowerOverFunds() public {
    _deposit(alice, address(nvda), 1e18);
    IPrivacyPool pool = _pool(address(nvda));
    vm.startPrank(publisher);
    vm.expectRevert(NomiroVault.OnlyTimelock.selector);
    vault.setPublisher(publisher);
    vm.expectRevert(NomiroVault.OnlyTimelock.selector);
    vault.setDepositCap(address(nvda), 0);
    vm.expectRevert(IState.OnlyEntrypoint.selector);
    pool.windDown();
    vm.expectRevert(IState.OnlyEntrypoint.selector);
    pool.deposit(publisher, 1, 1);
    vm.stopPrank();
  }

  function test_settingsWaitSixHours() public {
    bytes memory call = abi.encodeCall(vault.setDepositCap, (address(nvda), 100e18));
    vm.prank(owner);
    vm.expectRevert(NomiroVault.OnlyTimelock.selector);
    vault.setDepositCap(address(nvda), 100e18);
    vm.prank(alice);
    vm.expectRevert();
    timelock.schedule(address(vault), 0, call, 0, 0, 6 hours);
    vm.startPrank(owner);
    vm.expectRevert();
    timelock.schedule(address(vault), 0, call, 0, 0, 6 hours - 1);
    timelock.schedule(address(vault), 0, call, 0, 0, 6 hours);
    vm.warp(vm.getBlockTimestamp() + 6 hours - 1);
    vm.expectRevert();
    timelock.execute(address(vault), 0, call, 0, 0);
    vm.stopPrank();
    vm.warp(vm.getBlockTimestamp() + 1);
    vm.prank(bob); // anyone may execute after the delay
    timelock.execute(address(vault), 0, call, 0, 0);
    assertEq(vault.depositCap(address(nvda)), 100e18);
  }

  function test_timelockHasNoAdmin() public view {
    assertFalse(timelock.hasRole(timelock.DEFAULT_ADMIN_ROLE(), owner));
    assertFalse(timelock.hasRole(timelock.DEFAULT_ADMIN_ROLE(), address(this)));
    assertEq(timelock.getMinDelay(), 6 hours);
  }

  function test_publisherIsReplacedThroughTimelock() public {
    vm.prank(address(timelock));
    vault.setPublisher(bob);
    Note memory n = _deposit(alice, address(nvda), 1e18);
    vm.prank(publisher);
    vm.expectRevert(NomiroVault.OnlyPublisher.selector);
    vault.publish(_entry(address(nvda), n.label));
    vm.prank(bob);
    vault.publish(_entry(address(nvda), n.label));
  }

  function test_constructorRefusesForeignPools() public {
    address wv = address(_pool(address(nvda)).WITHDRAWAL_VERIFIER());
    address cv = address(_pool(address(nvda)).RAGEQUIT_VERIFIER());
    IPrivacyPool[] memory p = new IPrivacyPool[](1);
    p[0] = new PrivacyPoolComplex(alice, wv, cv, address(nvda)); // entry contract is not the new vault
    uint256[] memory one = new uint256[](1);
    one[0] = 1;
    vm.expectRevert(abi.encodeWithSelector(NomiroVault.BadPool.selector, 0));
    new NomiroVault(address(timelock), bob, publisher, wv, cv, p, one, one);
  }

  // ------------------------------------------------ ragequit with real proofs

  function test_ragequitNeedsNoPublisher() public {
    Note memory n = _deposit(alice, address(nvda), 3e18);
    IPrivacyPool pool = _pool(address(nvda));
    vm.prank(alice);
    pool.ragequit(_exitProof(n));
    assertEq(nvda.balanceOf(alice), 100e18);
    vm.prank(alice);
    vm.expectRevert(IState.NullifierAlreadySpent.selector);
    pool.ragequit(_exitProof(n));
  }

  function test_onlyExitAddressCanRagequit() public {
    Note memory n = _deposit(alice, address(nvda), 3e18);
    IPrivacyPool pool = _pool(address(nvda));
    vm.prank(bob);
    vm.expectRevert(IPrivacyPool.OnlyOriginalDepositor.selector);
    pool.ragequit(_exitProof(n));
  }

  function test_multiplierChangeLeavesRawAccountingIntact() public {
    Note memory n = _deposit(alice, address(nvda), 3e18);
    nvda.setMultiplier(1.07e18);
    vm.startPrank(alice);
    _pool(address(nvda)).ragequit(_exitProof(n));
    vm.stopPrank();
    assertEq(nvda.balanceOf(alice), 100e18);
  }

  function test_issuerBlockOnPoolFreezesButDoesNotSpendNotes() public {
    Note memory n = _deposit(alice, address(nvda), 3e18);
    IPrivacyPool pool = _pool(address(nvda));
    nvda.setBlocked(address(pool), true);
    vm.prank(alice);
    vm.expectRevert();
    pool.ragequit(_exitProof(n));
    nvda.setBlocked(address(pool), false);
    vm.prank(alice);
    pool.ragequit(_exitProof(n));
    assertEq(nvda.balanceOf(alice), 100e18);
  }

  function testFuzz_labelMatchesPool(uint96 value, uint256 pre) public {
    value = uint96(bound(value, 0.01e18, 40e18));
    pre = bound(pre, 1, FIELD - 1);
    vm.startPrank(alice);
    nvda.approve(address(vault), value);
    (uint256 label,) = vault.deposit(address(nvda), value, pre);
    vm.stopPrank();
    assertEq(_pool(address(nvda)).depositors(label), alice);
  }
}
