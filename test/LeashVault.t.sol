// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {LeashVault} from "../src/LeashVault.sol";

contract TestUSD8 is ERC20("tUSD8", "tUSD8") {
    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amt) external {
        _mint(to, amt);
    }
}

contract LeashVaultTest is Test {
    TestUSD8 token;
    LeashVault vault;
    address owner = makeAddr("owner");
    address payee = makeAddr("payee");
    address stranger = makeAddr("stranger");
    address relayer = makeAddr("relayer");
    uint256 sessionPk = 0xA11CE;
    address session;
    uint128 constant U = 1e6;

    function setUp() public {
        token = new TestUSD8();
        vault = new LeashVault(token);
        session = vm.addr(sessionPk);
        token.mint(owner, 1_000 * U);
        vm.prank(owner);
        token.approve(address(vault), type(uint256).max);
        vm.prank(payee);
        vault.registerPayee("Ada Design Studio");
        vm.startPrank(owner);
        vault.grantSession(session, 10 * U, 25 * U, 100 * U, uint64(block.timestamp + 7 days), "design agent");
        vault.allowPayee(session, payee, "Ada Design Studio");
        vm.stopPrank();
    }

    function _intent(address to, uint256 amt, bytes32 inv) internal view returns (LeashVault.Payment memory p) {
        p = LeashVault.Payment({
            session: session,
            payee: to,
            amount: amt,
            invoiceId: inv,
            memo: "logo work",
            nonce: vault.nonces(session),
            deadline: block.timestamp + 1 hours
        });
    }

    function _sign(LeashVault.Payment memory p, uint256 pk) internal view returns (bytes memory) {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, vault.paymentDigest(p));
        return abi.encodePacked(r, s, v);
    }

    function _pay(LeashVault.Payment memory p) internal returns (bool, uint256) {
        bytes memory sig = _sign(p, sessionPk);
        vm.prank(relayer);
        return vault.pay(p, sig);
    }

    function test_relayedPaymentSettles() public {
        (bool ok,) = _pay(_intent(payee, 7 * U, "INV-1"));
        assertTrue(ok);
        assertEq(token.balanceOf(payee), 7 * U);
        assertEq(token.balanceOf(owner), 993 * U);
        assertTrue(vault.invoiceSettled(owner, "INV-1"));
        (uint256 per, uint256 today, uint256 life) = vault.headroom(session);
        assertEq(per, 10 * U);
        assertEq(today, 18 * U);
        assertEq(life, 93 * U);
    }

    function test_sessionCanCallDirectlyWithoutSignature() public {
        LeashVault.Payment memory p = _intent(payee, 1 * U, "INV-D");
        vm.prank(session);
        (bool ok,) = vault.pay(p, "");
        assertTrue(ok);
    }

    function test_emptySignatureFromOtherCallerReverts() public {
        LeashVault.Payment memory p = _intent(payee, 1 * U, "INV-D");
        vm.prank(stranger);
        vm.expectRevert(LeashVault.BadSignature.selector);
        vault.pay(p, "");
    }

    function test_wrongSignerReverts() public {
        LeashVault.Payment memory p = _intent(payee, 1 * U, "INV-X");
        bytes memory sig = _sign(p, 0xB0B);
        vm.expectRevert(LeashVault.BadSignature.selector);
        vault.pay(p, sig);
    }

    function test_tamperedAmountReverts() public {
        LeashVault.Payment memory p = _intent(payee, 1 * U, "INV-X");
        bytes memory sig = _sign(p, sessionPk);
        p.amount = 9 * U;
        vm.expectRevert(LeashVault.BadSignature.selector);
        vault.pay(p, sig);
    }

    function test_replayReverts() public {
        LeashVault.Payment memory p = _intent(payee, 1 * U, "INV-R");
        bytes memory sig = _sign(p, sessionPk);
        vault.pay(p, sig);
        vm.expectRevert(LeashVault.BadNonce.selector);
        vault.pay(p, sig);
    }

    function test_duplicateInvoiceReverts() public {
        _pay(_intent(payee, 1 * U, "INV-DUP"));
        LeashVault.Payment memory p = _intent(payee, 1 * U, "INV-DUP");
        bytes memory sig = _sign(p, sessionPk);
        vm.expectRevert(LeashVault.InvoiceAlreadySettled.selector);
        vault.pay(p, sig);
    }

    function test_unlistedPayeeReverts_promptInjectionGuard() public {
        LeashVault.Payment memory p = _intent(stranger, 1 * U, "INV-EVIL");
        bytes memory sig = _sign(p, sessionPk);
        vm.expectRevert(LeashVault.PayeeNotAllowed.selector);
        vault.pay(p, sig);
    }

    function test_expiredIntentReverts() public {
        LeashVault.Payment memory p = _intent(payee, 1 * U, "INV-E");
        bytes memory sig = _sign(p, sessionPk);
        vm.warp(block.timestamp + 2 hours);
        vm.expectRevert(LeashVault.IntentExpired.selector);
        vault.pay(p, sig);
    }

    function test_overPerTxCapIsParkedThenApproved() public {
        (bool ok, uint256 id) = _pay(_intent(payee, 15 * U, "INV-BIG"));
        assertFalse(ok);
        assertEq(token.balanceOf(payee), 0);
        LeashVault.PendingPayment memory q = vault.getPending(id);
        assertEq(uint8(q.status), uint8(LeashVault.PendingStatus.Pending));
        assertEq(q.reason, "over per-payment cap");

        vm.prank(stranger);
        vm.expectRevert(LeashVault.NotOwner.selector);
        vault.approvePending(id);

        vm.prank(owner);
        vault.approvePending(id);
        assertEq(token.balanceOf(payee), 15 * U);
        assertTrue(vault.invoiceSettled(owner, "INV-BIG"));

        vm.prank(owner);
        vm.expectRevert(LeashVault.NotPending.selector);
        vault.approvePending(id);
    }

    function test_overDailyCapIsParkedAndWindowRolls() public {
        _pay(_intent(payee, 10 * U, "A"));
        _pay(_intent(payee, 10 * U, "B"));
        (bool ok, uint256 id) = _pay(_intent(payee, 10 * U, "C"));
        assertFalse(ok);
        assertEq(vault.getPending(id).reason, "over 24h cap");
        vm.prank(owner);
        vault.rejectPending(id);
        assertEq(uint8(vault.getPending(id).status), uint8(LeashVault.PendingStatus.Rejected));

        vm.warp(block.timestamp + 1 days);
        (ok,) = _pay(_intent(payee, 10 * U, "C"));
        assertTrue(ok);
    }

    function test_lifetimeCapReverts() public {
        for (uint256 i; i < 10; i++) {
            if (i > 0 && i % 2 == 0) vm.warp(block.timestamp + 1 days);
            _pay(_intent(payee, 10 * U, bytes32(i + 100)));
        }
        LeashVault.Payment memory p = _intent(payee, 1 * U, "LAST");
        bytes memory sig = _sign(p, sessionPk);
        vm.expectRevert(LeashVault.LifetimeCapExceeded.selector);
        vault.pay(p, sig);
    }

    function test_revokeStopsPaymentsAndApprovals() public {
        (, uint256 id) = _pay(_intent(payee, 15 * U, "BIG"));
        vm.prank(owner);
        vault.revokeSession(session);
        LeashVault.Payment memory p = _intent(payee, 1 * U, "AFTER");
        bytes memory sig = _sign(p, sessionPk);
        vm.expectRevert(LeashVault.SessionInactive.selector);
        vault.pay(p, sig);
        vm.prank(owner);
        vm.expectRevert(LeashVault.SessionInactive.selector);
        vault.approvePending(id);
        (uint256 a, uint256 b, uint256 c) = vault.headroom(session);
        assertEq(a + b + c, 0);
    }

    function test_sessionExpiry() public {
        vm.warp(block.timestamp + 8 days);
        LeashVault.Payment memory p = _intent(payee, 1 * U, "LATE");
        p.deadline = block.timestamp + 1;
        bytes memory sig = _sign(p, sessionPk);
        vm.expectRevert(LeashVault.SessionInactive.selector);
        vault.pay(p, sig);
    }

    function test_pauseIsAKillSwitch() public {
        vm.prank(owner);
        vault.setPaused(true);
        LeashVault.Payment memory p = _intent(payee, 1 * U, "P");
        bytes memory sig = _sign(p, sessionPk);
        vm.expectRevert(LeashVault.OwnerPaused.selector);
        vault.pay(p, sig);
        vm.prank(owner);
        vault.setPaused(false);
        vault.pay(p, sig);
        assertEq(token.balanceOf(payee), 1 * U);
    }

    function test_confirmationOfPayee_nameMismatch() public {
        vm.prank(owner);
        vm.expectRevert(LeashVault.NameMismatch.selector);
        vault.allowPayee(session, payee, "Ada Design Studi0");
        vm.prank(owner);
        vm.expectRevert(LeashVault.NameMismatch.selector);
        vault.allowPayee(session, stranger, "");
    }

    function test_confirmationOfPayee_renameFreezesPayments() public {
        vm.prank(payee);
        vault.registerPayee("Totally Ada (new bank details)");
        LeashVault.Payment memory p = _intent(payee, 1 * U, "R");
        bytes memory sig = _sign(p, sessionPk);
        vm.expectRevert(LeashVault.PayeeNameChanged.selector);
        vault.pay(p, sig);
    }

    function test_onlyOwnerManagesSession() public {
        vm.startPrank(stranger);
        vm.expectRevert(LeashVault.NotOwner.selector);
        vault.revokeSession(session);
        vm.expectRevert(LeashVault.NotOwner.selector);
        vault.allowPayee(session, payee, "Ada Design Studio");
        vm.stopPrank();
    }

    function test_grantValidation() public {
        vm.startPrank(owner);
        vm.expectRevert(LeashVault.SessionExists.selector);
        vault.grantSession(session, 1, 1, 1, uint64(block.timestamp + 1), "");
        vm.expectRevert(LeashVault.BadAmount.selector);
        vault.grantSession(address(9), 10, 5, 100, uint64(block.timestamp + 1), "");
        vm.expectRevert(LeashVault.SessionInactive.selector);
        vault.grantSession(address(9), 1, 1, 1, uint64(block.timestamp), "");
        vm.expectRevert(LeashVault.BadSession.selector);
        vault.grantSession(owner, 1, 1, 1, uint64(block.timestamp + 1), "");
        vm.stopPrank();
    }

    function testFuzz_neverExceedsCapsWithoutApproval(uint96 a, uint96 b, uint96 c) public {
        uint256[3] memory amts = [uint256(a % (20 * U)) + 1, uint256(b % (20 * U)) + 1, uint256(c % (20 * U)) + 1];
        for (uint256 i; i < 3; i++) {
            _pay(_intent(payee, amts[i], bytes32(i + 1)));
        }
        assertLe(token.balanceOf(payee), 25 * U);
        LeashVault.Session memory s = vault.getSession(session);
        assertLe(s.spentInWindow, s.dailyCap);
    }
}
