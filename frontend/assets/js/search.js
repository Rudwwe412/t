class SearchManager {
    constructor() {
        this.searchInput = null;
        this.suggestionsContainer = null;
        this.isSearching = false;
        this.searchTimeout = null;
        this.init();
    }

    init() {
        document.addEventListener('DOMContentLoaded', () => {
            this.setupSearch();
        });
    }

    setupSearch() {
        this.searchInput = document.getElementById('searchInput') || document.getElementById('categorySearch');
        if (!this.searchInput) return;

        // Создаем контейнер для подсказок
        this.createSuggestionsContainer();

        // Добавляем обработчики событий
        this.searchInput.addEventListener('input', (e) => {
            this.handleInput(e.target.value);
        });

        this.searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                this.performSearch(e.target.value);
            } else if (e.key === 'Escape') {
                this.hideSuggestions();
            }
        });

        this.searchInput.addEventListener('blur', () => {
            // Задержка чтобы клик по подсказке успел сработать
            setTimeout(() => this.hideSuggestions(), 200);
        });

        this.searchInput.addEventListener('focus', () => {
            if (this.searchInput.value.length >= 3) {
                this.showSuggestions();
            }
        });

        // Обработчик клика по кнопке поиска
        const searchBtn = document.querySelector('.search-btn');
        if (searchBtn) {
            searchBtn.addEventListener('click', (e) => {
                e.preventDefault();
                this.performSearch(this.searchInput.value);
            });
        }

        // Закрываем подсказки при клике вне поиска
        document.addEventListener('click', (e) => {
            if (!this.searchInput.contains(e.target) && !this.suggestionsContainer.contains(e.target)) {
                this.hideSuggestions();
            }
        });
    }

    createSuggestionsContainer() {
        this.suggestionsContainer = document.createElement('div');
        this.suggestionsContainer.className = 'search-suggestions';
        this.suggestionsContainer.style.cssText = `
            position: absolute;
            top: 100%;
            left: 0;
            right: 0;
            background: white;
            border: 1px solid #ddd;
            border-top: none;
            border-radius: 0 0 8px 8px;
            box-shadow: 0 4px 6px rgba(0,0,0,0.1);
            z-index: 1000;
            max-height: 300px;
            overflow-y: auto;
            display: none;
        `;

        // Находим родительский контейнер поиска
        const searchContainer = this.searchInput.closest('.search-container') || this.searchInput.closest('.search-box');
        if (searchContainer) {
            searchContainer.style.position = 'relative';
            searchContainer.appendChild(this.suggestionsContainer);
        }
    }

    handleInput(query) {
        if (this.searchTimeout) {
            clearTimeout(this.searchTimeout);
        }

        if (query.length < 3) {
            this.hideSuggestions();
            return;
        }

        // Задержка для уменьшения количества запросов
        this.searchTimeout = setTimeout(() => {
            this.loadSuggestions(query);
        }, 300);
    }

    async loadSuggestions(query) {
        if (this.isSearching) {
            console.log('Search already in progress, skipping...');
            return;
        }
        this.isSearching = true;

        try {
            // Используем существующий API каталога для получения товаров
            const response = await fetch(`/api/v1/catalog/variants?search=${encodeURIComponent(query)}&limit=5`);
            const data = await response.json();

            if (data.variants && data.variants.length > 0) {
                // Извлекаем уникальные имена товаров
                const suggestions = [...new Set(data.variants.map(v => v.base_name || v.name.split(' (')[0]))].slice(0, 5);
                this.renderSuggestions(suggestions);
                this.showSuggestions();
            } else {
                this.hideSuggestions();
            }
        } catch (error) {
            console.error('Error loading suggestions:', error);
            this.hideSuggestions();
        } finally {
            // Make sure to reset the flag
            this.isSearching = false;
        }
    }

    renderSuggestions(suggestions) {
        this.suggestionsContainer.innerHTML = suggestions.map(suggestion => `
            <div class="suggestion-item" onclick="searchManager.selectSuggestion('${suggestion.replace(/'/g, "\\'")}')">
                <i class="fas fa-search"></i>
                <span>${suggestion}</span>
            </div>
        `).join('');

        // Добавляем стили для элементов подсказок
        if (!document.getElementById('search-suggestions-styles')) {
            const styles = document.createElement('style');
            styles.id = 'search-suggestions-styles';
            styles.textContent = `
                .suggestion-item {
                    padding: 12px 16px;
                    cursor: pointer;
                    display: flex;
                    align-items: center;
                    gap: 8px;
                    border-bottom: 1px solid #f0f0f0;
                    transition: background-color 0.2s;
                }
                .suggestion-item:hover {
                    background-color: #f8f9fa;
                }
                .suggestion-item:last-child {
                    border-bottom: none;
                }
                .suggestion-item i {
                    color: #666;
                    width: 14px;
                }
                .suggestion-item span {
                    color: #333;
                    font-size: 14px;
                }
            `;
            document.head.appendChild(styles);
        }
    }

    selectSuggestion(query) {
        this.searchInput.value = query;
        this.hideSuggestions();
        this.performSearch(query);
    }

    showSuggestions() {
        this.suggestionsContainer.style.display = 'block';
    }

    hideSuggestions() {
        this.suggestionsContainer.style.display = 'none';
    }

    performSearch(query) {
        if (!query || query.trim().length === 0) return;

        const trimmedQuery = query.trim();

        // Перенаправляем на страницу каталога с поисковым запросом
        const targetUrl = `/ultra-catalog?search=${encodeURIComponent(trimmedQuery)}`;

        // Если мы уже на странице каталога, обновляем результаты
        if (window.location.pathname === '/ultra-catalog') {
            // Обновляем URL
            const url = new URL(window.location);
            url.searchParams.set('search', trimmedQuery);
            window.history.pushState({}, '', url);

            // Обновляем поиск в каталоге
            if (window.ultraCatalog) {
                window.ultraCatalog.searchQuery = trimmedQuery;
                window.ultraCatalog.currentPage = 1;
                window.ultraCatalog.loadProducts();
            }
        } else {
            // Переходим на страницу каталога
            window.location.href = targetUrl;
        }
    }
}

// Глобальная функция для совместимости с существующим кодом
function searchProducts() {
    const searchInput = document.getElementById('searchInput') || document.getElementById('categorySearch');
    if (searchInput && window.searchManager) {
        window.searchManager.performSearch(searchInput.value);
    }
}

// Инициализируем поиск
window.searchManager = new SearchManager();