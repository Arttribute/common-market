// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title Resolver for every *.commonmarket.eth agent name
/// @notice Answers ENS lookups with an EIP-3668 offchain lookup. The Common Market gateway reads each agent's
///         records from the live market and signs them; this contract only accepts answers from its signers.
contract OffchainResolver {
    error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData);
    error ResponseExpired();
    error UnknownSigner();
    error OnlyOwner();

    event SignerChanged(address indexed signer, bool allowed);
    event UrlChanged(string url);

    address public immutable owner;
    string public url;
    mapping(address => bool) public signers;

    constructor(string memory url_, address signer) {
        owner = msg.sender;
        url = url_;
        signers[signer] = true;
        emit SignerChanged(signer, true);
        emit UrlChanged(url_);
    }

    function setSigner(address signer, bool allowed) external {
        if (msg.sender != owner) revert OnlyOwner();
        signers[signer] = allowed;
        emit SignerChanged(signer, allowed);
    }

    function setUrl(string calldata url_) external {
        if (msg.sender != owner) revert OnlyOwner();
        url = url_;
        emit UrlChanged(url_);
    }

    /// @dev ENSIP-10 extended resolution.
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory) {
        bytes memory callData = abi.encodeWithSelector(bytes4(keccak256("resolve(bytes,bytes)")), name, data);
        string[] memory urls = new string[](1);
        urls[0] = url;
        revert OffchainLookup(address(this), urls, callData, this.resolveWithProof.selector, callData);
    }

    function resolveWithProof(bytes calldata response, bytes calldata extraData) external view returns (bytes memory) {
        (bytes memory result, uint64 expires, bytes memory sig) = abi.decode(response, (bytes, uint64, bytes));
        if (expires < block.timestamp) revert ResponseExpired();
        bytes32 hash = keccak256(abi.encodePacked(hex"1900", address(this), expires, keccak256(extraData), keccak256(result)));
        if (!signers[_recover(hash, sig)]) revert UnknownSigner();
        return result;
    }

    function supportsInterface(bytes4 interfaceId) external pure returns (bool) {
        return interfaceId == 0x9061b923 || interfaceId == 0x01ffc9a7;
    }

    function _recover(bytes32 hash, bytes memory sig) private pure returns (address) {
        if (sig.length != 65) return address(0);
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly {
            r := mload(add(sig, 32))
            s := mload(add(sig, 64))
            v := byte(0, mload(add(sig, 96)))
        }
        if (uint256(s) > 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0) return address(0);
        return ecrecover(hash, v, r, s);
    }
}
