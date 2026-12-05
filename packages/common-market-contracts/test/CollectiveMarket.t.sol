// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {CollectiveMarket} from "../src/CollectiveMarket.sol";

interface Vm {
    function deal(address, uint256) external;
    function prank(address) external;
    function warp(uint256) external;
    function chainId(uint256) external;
    function expectRevert(bytes4) external;
}

contract CollectiveMarketTest {
    Vm private constant VM = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address private constant REGISTRAR = address(11);
    address private constant COORDINATOR = address(12);
    address private constant TREASURER = address(13);
    address private constant BARGAINER = address(14);
    address private constant INCUMBENT = address(21);
    address private constant ALTERNATIVE = address(22);
    address private constant AMARA = address(31);
    address private constant JO = address(32);
    address private constant THIRD = address(33);
    address private constant DELEGATE = address(41);
    CollectiveMarket private market;

    function setUp() public {
        market = new CollectiveMarket(REGISTRAR, COORDINATOR, TREASURER, BARGAINER, 200);
        admit(AMARA, bytes32("one"));
        admit(JO, bytes32("two"));
        VM.prank(COORDINATOR);
        market.setSupplier(INCUMBENT, true);
        VM.prank(COORDINATOR);
        market.setSupplier(ALTERNATIVE, true);
        VM.deal(AMARA, 100 ether);
        VM.deal(JO, 100 ether);
        VM.deal(THIRD, 100 ether);
    }

    function testDuplicatePersonAndUnverifiedWalletCannotInflateDemand() public {
        open();
        VM.expectRevert(CollectiveMarket.DuplicatePerson.selector);
        VM.prank(REGISTRAR);
        market.admit(THIRD, bytes32("one"));

        VM.expectRevert(CollectiveMarket.Unauthorized.selector);
        VM.prank(THIRD);
        market.commit{value: 2 ether}(1, address(0), 2, 100, 200, false);
        commit(1, AMARA, DELEGATE);
        VM.expectRevert(CollectiveMarket.AlreadyCommitted.selector);
        VM.prank(AMARA);
        market.commit{value: 2 ether}(1, address(0), 2, 100, 200, false);
        require(market.getRound(1).fundedMembers == 1);
        require(market.getRound(1).escrowed == 2 ether);
    }

    function testHederaMandatesUseTinybarsForEscrow() public {
        VM.chainId(296);
        market = new CollectiveMarket(REGISTRAR, COORDINATOR, TREASURER, BARGAINER, 200);
        require(market.PRICE_TICK() == 1_000_000);
        admit(AMARA, bytes32("one"));
        open();
        VM.prank(AMARA);
        market.commit{value: 12_000_000}(1, DELEGATE, 2, 6, 250, true);
        require(market.getRound(1).escrowed == 12_000_000);
        require(market.getMandate(1, AMARA).deposit == 12_000_000);
    }

    function testTreasurerAndOwnerMandateBothConstrainSettlement() public {
        fund(1);
        bytes32 overpriced = offer(1, INCUMBENT, 101, false);
        VM.expectRevert(CollectiveMarket.MandateMismatch.selector);
        VM.prank(DELEGATE);
        market.acceptQuote(1, overpriced, AMARA);

        bytes32 retaining = offer(1, ALTERNATIVE, 50, true);
        VM.expectRevert(CollectiveMarket.MandateMismatch.selector);
        VM.prank(JO);
        market.acceptQuote(1, retaining, JO);

        bytes32 eligible = offer(1, ALTERNATIVE, 50, false);
        VM.prank(DELEGATE);
        market.acceptQuote(1, eligible, AMARA);
        VM.expectRevert(CollectiveMarket.InsufficientDemand.selector);
        market.settle(1, eligible);
        require(market.getRound(1).escrowed == 4 ether);

        VM.prank(JO);
        market.acceptQuote(1, eligible, JO);
        market.settle(1, eligible);
        require(market.getMandate(1, AMARA).allocatedPacks == 2);
        require(market.withdrawable(AMARA) == 1 ether);
        require(market.withdrawable(JO) == 1 ether);
        require(market.withdrawable(ALTERNATIVE) == 1.96 ether);
        require(market.withdrawable(BARGAINER) == 0.04 ether);
        require(market.getRound(1).escrowed == 0);
    }

    function testStrikeRequiresDistinctOwnersAndBlocksPreviouslyApprovedPayment() public {
        fund(1);
        bytes32 first = offer(1, INCUMBENT, 50, false);
        acceptBoth(1, first);
        market.settle(1, first);
        fund(2);
        bytes32 incumbent = offer(2, INCUMBENT, 60, false);
        acceptBoth(2, incumbent);
        VM.expectRevert(CollectiveMarket.Unauthorized.selector);
        VM.prank(DELEGATE);
        market.voteStrike(2, true);
        VM.prank(AMARA);
        market.voteStrike(2, true);
        VM.prank(AMARA);
        market.voteStrike(2, true);
        require(market.getRound(2).strikeVotes == 1);
        VM.prank(JO);
        market.voteStrike(2, true);
        require(market.getRound(2).strikeActive);
        VM.expectRevert(CollectiveMarket.IncumbentSuspended.selector);
        market.settle(2, incumbent);
        require(market.getRound(2).escrowed == 4 ether);
        bytes32 alternative = offer(2, ALTERNATIVE, 45, false);
        acceptBoth(2, alternative);
        market.settle(2, alternative);
        require(market.getRound(2).winningQuote == alternative);
    }

    function testRevokedDelegationWithdrawsAcceptance() public {
        fund(1);
        bytes32 quote = offer(1, INCUMBENT, 50, false);
        acceptBoth(1, quote);
        VM.prank(AMARA);
        market.revokeDelegate(1);
        VM.expectRevert(CollectiveMarket.Unauthorized.selector);
        VM.prank(DELEGATE);
        market.acceptQuote(1, quote, AMARA);
        VM.expectRevert(CollectiveMarket.InsufficientDemand.selector);
        market.settle(1, quote);
        VM.prank(AMARA);
        market.acceptQuote(1, quote, AMARA);
        market.settle(1, quote);
    }

    function testExpiryAndDisabledCredentialPreserveRefunds() public {
        open();
        commit(1, AMARA, DELEGATE);
        commit(1, JO, address(0));
        VM.prank(REGISTRAR);
        market.setMemberActive(JO, false);
        require(market.getRound(1).fundedMembers == 1);
        require(market.withdrawable(JO) == 2 ether);
        VM.warp(block.timestamp + 2 hours);
        market.expire(1);
        require(market.withdrawable(AMARA) == 2 ether);
        require(market.getRound(1).escrowed == 0);
        VM.prank(AMARA);
        market.withdraw();
        require(AMARA.balance == 100 ether);
    }

    function open() private {
        VM.prank(COORDINATOR);
        market.openRound(uint64(block.timestamp + 1 hours), 2);
    }

    function fund(uint256 round) private {
        open();
        commit(round, AMARA, DELEGATE);
        commit(round, JO, address(0));
        VM.prank(COORDINATOR);
        market.beginBidding(round);
    }

    function admit(address owner, bytes32 id) private {
        VM.prank(REGISTRAR);
        market.admit(owner, id);
    }

    function commit(uint256 round, address owner, address delegate) private {
        VM.prank(owner);
        market.commit{value: 2 ether}(round, delegate, 2, 100, 200, false);
    }

    function offer(uint256 round, address supplier, uint32 price, bool retention) private returns (bytes32) {
        VM.prank(supplier);
        bytes32 id = market.submitQuote(round, keccak256(abi.encode(price, retention)), price, 4, 8, 120, retention);
        VM.prank(TREASURER);
        market.reviewQuote(round, id, true);
        return id;
    }

    function acceptBoth(uint256 round, bytes32 quote) private {
        VM.prank(DELEGATE);
        market.acceptQuote(round, quote, AMARA);
        VM.prank(JO);
        market.acceptQuote(round, quote, JO);
    }
}
