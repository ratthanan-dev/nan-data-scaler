"""
Pipeline Dashboard - Terminal-based monitoring using Rich library.
Shows pipeline status, records count, errors, and API usage.
"""

import asyncio
import logging
from datetime import datetime, timedelta
from typing import Optional

from rich.console import Console
from rich.table import Table
from rich.panel import Panel
from rich.layout import Layout
from rich.live import Live
from rich.text import Text
from rich import box

logger = logging.getLogger(__name__)
console = Console()


class PipelineDashboard:
    """
    Terminal dashboard for monitoring pipeline status.
    Uses Rich library for rich text formatting.
    """
    
    def __init__(self):
        self.stats = {
            "total_records": 0,
            "today_records": 0,
            "total_errors": 0,
            "today_errors": 0,
            "gemini_calls": 0,
            "groq_calls": 0,
            "tokens_used": 0,
            "pipeline_status": "idle",
            "last_run": None,
            "qdrant_vectors": 0,
            "neo4j_nodes": 0,
            "neo4j_relationships": 0,
            "mongodb_docs": 0,
            "redis_keys": 0
        }
        
        self._mongo_client = None
        self._redis_cache = None
        self._qdrant_store = None
        self._neo4j_graph = None
    
    async def load_from_services(self) -> None:
        """Load stats from connected services."""
        try:
            # MongoDB stats
            from src.storage.mongodb_client import get_mongo_client
            mongo = await get_mongo_client()
            self.stats["mongodb_docs"] = await mongo.count_documents()
            
            summary = await mongo.get_stats_summary(days=7)
            self.stats["total_records"] = summary.get("total_records", 0)
            self.stats["total_errors"] = summary.get("total_errors", 0)
            self.stats["gemini_calls"] = summary.get("total_api_calls", 0)
            self.stats["tokens_used"] = summary.get("total_tokens", 0)
            
        except Exception as e:
            logger.debug(f"MongoDB stats unavailable: {e}")
        
        try:
            # Redis stats
            from src.storage.redis_cache import get_redis_cache
            redis = get_redis_cache()
            all_stats = redis.get_all_stats()
            self.stats["redis_keys"] = len(list(redis.connect().scan_iter(match="*")))
            
            # Merge redis stats
            for key, value in all_stats.items():
                if key in self.stats:
                    self.stats[key] = value
                    
        except Exception as e:
            logger.debug(f"Redis stats unavailable: {e}")
        
        try:
            # Qdrant stats
            from src.storage.qdrant_store import get_qdrant_store
            qdrant = get_qdrant_store()
            info = qdrant.get_collection_info()
            self.stats["qdrant_vectors"] = info.get("vectors_count", 0)
            
        except Exception as e:
            logger.debug(f"Qdrant stats unavailable: {e}")
        
        try:
            # Neo4j stats
            from src.storage.neo4j_graph import get_neo4j_graph
            neo4j = get_neo4j_graph()
            node_stats = neo4j.get_stats()
            self.stats["neo4j_nodes"] = sum(node_stats.values())
            self.stats["neo4j_relationships"] = neo4j.count_relationships()
            
        except Exception as e:
            logger.debug(f"Neo4j stats unavailable: {e}")
    
    def _make_header(self) -> Panel:
        """Create header panel."""
        status_emoji = {
            "idle": "😴",
            "running": "🚀",
            "error": "❌",
            "paused": "⏸️"
        }
        
        status = self.stats.get("pipeline_status", "idle")
        emoji = status_emoji.get(status, "❓")
        
        title = Text()
        title.append("🏭 ", style="bold")
        title.append("Nan Data Pipeline Dashboard", style="bold cyan")
        title.append(f"  {emoji} ", style="bold")
        title.append(status.upper(), style="bold green" if status == "running" else "bold yellow")
        
        return Panel(title, box=box.DOUBLE)
    
    def _make_records_table(self) -> Table:
        """Create records statistics table."""
        table = Table(title="📊 Records", box=box.ROUNDED)
        table.add_column("Metric", style="cyan")
        table.add_column("Value", justify="right", style="green")
        
        table.add_row("Total Records", f"{self.stats['total_records']:,}")
        table.add_row("Today's Records", f"{self.stats['today_records']:,}")
        table.add_row("Total Errors", f"{self.stats['total_errors']:,}")
        table.add_row("Today's Errors", f"{self.stats['today_errors']:,}")
        
        return table
    
    def _make_api_table(self) -> Table:
        """Create API usage table."""
        table = Table(title="🤖 AI API Usage", box=box.ROUNDED)
        table.add_column("Provider", style="cyan")
        table.add_column("Calls", justify="right", style="green")
        
        table.add_row("Gemini Calls", f"{self.stats['gemini_calls']:,}")
        table.add_row("Groq Calls", f"{self.stats['groq_calls']:,}")
        table.add_row("Tokens Used", f"{self.stats['tokens_used']:,}")
        
        return table
    
    def _make_storage_table(self) -> Table:
        """Create storage statistics table."""
        table = Table(title="💾 Storage", box=box.ROUNDED)
        table.add_column("Service", style="cyan")
        table.add_column("Count", justify="right", style="green")
        table.add_column("Status", style="yellow")
        
        # MongoDB
        mongo_status = "✅" if self.stats['mongodb_docs'] > 0 else "⚪"
        table.add_row("MongoDB Docs", f"{self.stats['mongodb_docs']:,}", mongo_status)
        
        # Qdrant
        qdrant_status = "✅" if self.stats['qdrant_vectors'] > 0 else "⚪"
        table.add_row("Qdrant Vectors", f"{self.stats['qdrant_vectors']:,}", qdrant_status)
        
        # Neo4j
        neo4j_status = "✅" if self.stats['neo4j_nodes'] > 0 else "⚪"
        table.add_row("Neo4j Nodes", f"{self.stats['neo4j_nodes']:,}", neo4j_status)
        table.add_row("Neo4j Relations", f"{self.stats['neo4j_relationships']:,}", neo4j_status)
        
        # Redis
        redis_status = "✅" if self.stats['redis_keys'] > 0 else "⚪"
        table.add_row("Redis Keys", f"{self.stats['redis_keys']:,}", redis_status)
        
        return table
    
    def render(self) -> None:
        """Render dashboard to terminal."""
        console.clear()
        
        # Header
        console.print(self._make_header())
        console.print()
        
        # Stats tables side by side
        from rich.columns import Columns
        
        columns = Columns([
            self._make_records_table(),
            self._make_api_table(),
            self._make_storage_table()
        ], equal=True, expand=True)
        
        console.print(columns)
        
        # Footer
        console.print()
        last_run = self.stats.get("last_run")
        if last_run:
            console.print(f"[dim]Last run: {last_run}[/dim]")
        console.print(f"[dim]Updated: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}[/dim]")
    
    async def run_live(self, refresh_interval: int = 5) -> None:
        """Run live dashboard with auto-refresh."""
        with Live(console=console, refresh_per_second=1) as live:
            while True:
                try:
                    await self.load_from_services()
                    self.render()
                    await asyncio.sleep(refresh_interval)
                except KeyboardInterrupt:
                    break


# ============================================================
# Simple CLI Commands
# ============================================================

def show_stats():
    """Show current pipeline statistics (one-shot)."""
    console.print("\n[bold cyan]🏭 Nan Data Pipeline - Status[/bold cyan]\n")
    
    dashboard = PipelineDashboard()
    
    # Try to load from services
    try:
        asyncio.run(dashboard.load_from_services())
    except Exception as e:
        console.print(f"[yellow]Warning: Could not connect to all services: {e}[/yellow]")
    
    dashboard.render()


def show_errors(limit: int = 10):
    """Show recent errors."""
    console.print("\n[bold red]❌ Recent Errors[/bold red]\n")
    
    # Try to load from MongoDB
    try:
        from src.storage.mongodb_client import MongoDBClient
        
        async def get_errors():
            client = MongoDBClient()
            await client.connect()
            
            errors = await client.find_by_filter(
                {"status": "error"},
                limit=limit
            )
            
            await client.close()
            return errors
        
        errors = asyncio.run(get_errors())
        
        if not errors:
            console.print("[green]No errors found![/green]")
            return
        
        table = Table(box=box.ROUNDED)
        table.add_column("ID", style="cyan")
        table.add_column("Title", style="white")
        table.add_column("Error", style="red")
        table.add_column("Time", style="dim")
        
        for err in errors:
            table.add_row(
                err.get("doc_id", "?")[:20],
                err.get("title", "?")[:30],
                str(err.get("error", "?"))[:40],
                str(err.get("updated_at", "?"))[:19]
            )
        
        console.print(table)
        
    except Exception as e:
        console.print(f"[red]Error loading errors: {e}[/red]")


def check_services():
    """Check connectivity to all services."""
    console.print("\n[bold cyan]🔍 Service Health Check[/bold cyan]\n")
    
    services = []
    
    # Redis
    try:
        from src.storage.redis_cache import RedisCache
        redis = RedisCache()
        redis.connect().ping()
        services.append(("Redis", "✅ Connected", "green"))
    except Exception as e:
        services.append(("Redis", f"❌ {e}", "red"))
    
    # MongoDB
    try:
        from src.storage.mongodb_client import MongoDBClient
        
        async def check_mongo():
            client = MongoDBClient()
            await client.connect()
            await client.close()
        
        asyncio.run(check_mongo())
        services.append(("MongoDB", "✅ Connected", "green"))
    except Exception as e:
        services.append(("MongoDB", f"❌ {e}", "red"))
    
    # Qdrant
    try:
        from src.storage.qdrant_store import QdrantStore
        qdrant = QdrantStore()
        qdrant._get_client()
        services.append(("Qdrant", "✅ Connected", "green"))
    except Exception as e:
        services.append(("Qdrant", f"❌ {e}", "red"))
    
    # Neo4j
    try:
        from src.storage.neo4j_graph import Neo4jGraph
        neo4j = Neo4jGraph()
        neo4j.connect()
        neo4j.close()
        services.append(("Neo4j", "✅ Connected", "green"))
    except Exception as e:
        services.append(("Neo4j", f"❌ {e}", "red"))
    
    # Print results
    table = Table(box=box.ROUNDED)
    table.add_column("Service", style="cyan")
    table.add_column("Status")
    
    for name, status, color in services:
        table.add_row(name, f"[{color}]{status}[/{color}]")
    
    console.print(table)


if __name__ == "__main__":
    import sys
    
    if len(sys.argv) > 1:
        cmd = sys.argv[1]
        
        if cmd == "live":
            asyncio.run(PipelineDashboard().run_live())
        elif cmd == "errors":
            limit = int(sys.argv[2]) if len(sys.argv) > 2 else 10
            show_errors(limit)
        elif cmd == "health":
            check_services()
        else:
            print(f"Unknown command: {cmd}")
            print("Usage: python -m src.ui.dashboard [live|errors|health]")
    else:
        show_stats()
