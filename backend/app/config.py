"""Application configuration loaded from environment variables."""

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings conforming to API_CONTRACT.md Section 1."""

    model_config = SettingsConfigDict(
        env_file=(".env", "../.env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Server
    BACKEND_PORT: int = 8000
    FRONTEND_PORT: int = 3000

    # Database
    DATABASE_URL: str = "sqlite+aiosqlite:///./aegis_agent.db"

    # Monitor & EVM Testnet
    MONITOR_MODE: Literal["simulator", "hybrid", "rpc"] = "simulator"
    POLL_INTERVAL_SECONDS: int = 6
    CHAIN_ID: int = 11155111
    CHAIN_NAME: str = "Ethereum Sepolia"
    WEB3_RPC_URL: str = ""
    GUARDIAN_PRIVATE_KEY: str = ""
    VAULT_CONTRACT_ADDRESS: str = "0x742d35Cc6634C0532925a3b844Bc454e4438f44e"
    TOKEN_CONTRACT_ADDRESS: str = "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984"
    BLOCK_EXPLORER_URL: str = "https://sepolia.etherscan.io"

    # LLM Provider
    LLM_PROVIDER: Literal["auto", "openai", "anthropic", "gemini", "heuristic"] = "auto"
    OPENAI_API_KEY: str = ""
    OPENAI_MODEL: str = "gpt-4o-mini"
    ANTHROPIC_API_KEY: str = ""
    ANTHROPIC_MODEL: str = "claude-3-5-sonnet-latest"
    GEMINI_API_KEY: str = ""
    GEMINI_MODEL: str = "gemini-2.5-flash"

    def resolved_llm_provider(self) -> str:
        """Resolve 'auto' into the concrete active LLM provider."""
        provider = self.LLM_PROVIDER.lower()
        if provider == "heuristic":
            return "heuristic"
        if provider == "openai":
            return "openai" if self.OPENAI_API_KEY else "heuristic"
        if provider == "anthropic":
            return "anthropic" if self.ANTHROPIC_API_KEY else "heuristic"
        if provider == "gemini":
            return "gemini" if self.GEMINI_API_KEY else "heuristic"
        # auto resolution order
        if self.OPENAI_API_KEY:
            return "openai"
        if self.ANTHROPIC_API_KEY:
            return "anthropic"
        if self.GEMINI_API_KEY:
            return "gemini"
        return "heuristic"


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
