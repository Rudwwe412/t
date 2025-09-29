/**
 * Catalog Page Manager
 */
class CatalogManager {
    constructor() {
        this.products = [];
        this.categories = [];
        this.currentPage = 1;
        this.totalPages = 1;
        this.itemsPerPage = 20;
        this.isLoading = false;
        this.currentFilters = {};
        this.currentSort = 'popular';
        this.currentView = 'grid';
        this.selectedCategory = null;
        this.selectedSubcategory = null;

        this.init();
    }

    async init() {
        // Получаем параметры из URL
        this.parseUrlParams();

        // Загружаем данные
        await this.loadCategories();
        await this.loadProducts();

        // Инициализируем UI
        this.initializeFilters();
        this.bindEvents();
    }

    parseUrlParams() {
        const params = new URLSearchParams(window.location.search);
        this.selectedCategory = params.get('category');
        this.selectedSubcategory = params.get('subcategory');
        this.currentSort = params.get('sort') || 'popular';

        // Обновляем селект сортировки
        const sortSelect = document.getElementById('sortSelect');
        if (sortSelect) {
            sortSelect.value = this.currentSort;
        }
    }

    async loadCategories() {
        try {
            const response = await fetch('/api/v1/catalog/categories');
            const data = await response.json();
            this.categories = data.categories || [];
            this.renderCategories();
        } catch (error) {
            console.error('Ошибка загрузки категорий:', error);
        }
    }

    async loadProducts(append = false) {
        if (this.isLoading) return;

        this.isLoading = true;
        window.UIUtils.showLoading('productsGrid', 'Загрузка товаров...');

        try {
            const params = {
                page: append ? this.currentPage + 1 : 1,
                limit: this.itemsPerPage,
                sort: this.currentSort,
                ...this.currentFilters
            };

            if (this.selectedCategory) {
                params.category = this.selectedCategory;
            }

            if (this.selectedSubcategory) {
                params.subcategory = this.selectedSubcategory;
            }

            const searchInput = document.getElementById('searchInput');
            if (searchInput && searchInput.value.trim()) {
                params.q = searchInput.value.trim();
            }

            const response = await window.api.getProducts(params);

            if (append) {
                this.products = [...this.products, ...response.variants];
                this.currentPage += 1;
            } else {
                this.products = response.variants;
                this.currentPage = 1;
            }

            this.totalPages = Math.ceil(response.total_count / this.itemsPerPage);
            this.renderProducts();
            this.updateProductsCount(response.total_count);
            this.updatePagination();

        } catch (error) {
            console.error('Ошибка загрузки товаров:', error);
            window.UIUtils.showError('productsGrid', 'Не удалось загрузить товары', 'catalogManager.loadProducts()');
        } finally {
            this.isLoading = false;
            window.UIUtils.hideLoading('productsGrid');
        }
    }

    renderCategories() {
        const container = document.getElementById('categoriesList');
        if (!container) return;

        let html = '<div class="category-item all-categories">';
        html += '<a href="/catalog" class="category-link active">Все товары</a>';
        html += '</div>';

        this.categories.forEach(category => {
            const isSelected = this.selectedCategory === category.handle;

            html += `<div class="category-item ${isSelected ? 'selected' : ''}">`;
            html += `<a href="/catalog?category=${category.handle}" class="category-link ${isSelected ? 'active' : ''}">`;
            html += `<i class="fas fa-${this.getCategoryIcon(category.name)}"></i>`;
            html += `${category.name}`;
            html += '</a>';

            if (category.subcategories && category.subcategories.length > 0) {
                html += '<div class="subcategories">';
                category.subcategories.forEach(sub => {
                    const isSubSelected = this.selectedSubcategory === sub.handle;
                    html += `<a href="/catalog?category=${category.handle}&subcategory=${sub.handle}" `;
                    html += `class="subcategory-link ${isSubSelected ? 'active' : ''}">${sub.name}</a>`;
                });
                html += '</div>';
            }

            html += '</div>';
        });

        container.innerHTML = html;
    }

    getCategoryIcon(categoryName) {
        const iconMap = {
            'Смартфоны': 'mobile-alt',
            'Ноутбуки': 'laptop',
            'Планшеты': 'tablet-alt',
            'Наушники': 'headphones',
            'Часы': 'clock',
            'Аксессуары': 'plug'
        };

        for (const [key, icon] of Object.entries(iconMap)) {
            if (categoryName.toLowerCase().includes(key.toLowerCase())) {
                return icon;
            }
        }

        return 'tag';
    }

    renderProducts() {
        const grid = document.getElementById('productsGrid');
        if (!grid) return;

        if (this.products.length === 0) {
            grid.innerHTML = window.UIComponents.createEmptyState(
                'search',
                'Товары не найдены',
                '<button onclick="catalogManager.clearFilters()" class="btn btn-outline">Сбросить фильтры</button>'
            );
            return;
        }

        // Map variants to product format for UIComponents
        const productsForRender = this.products.map(variant => ({
            variant_id: variant.variant_id,
            handle: variant.product_handle,
            name: variant.name,
            display_name: variant.name,
            brand: variant.brand,
            image_url: variant.image_url,
            price: variant.min_price_rub,
            stock: variant.total_stock,
            specifications: []
        }));

        grid.innerHTML = window.UIComponents.createProductGrid(productsForRender, {
            onCardClick: 'products.showProductDetails',
            onAddToCart: `catalogManager.addVariantToCartById`
        });

        // Анимация появления
        window.UIComponents.animateCards(grid);
    }


    async addVariantToCartById(variantId, productHandle) {
        console.log('🛒 ФУНКЦИЯ ВЫЗВАНА! addVariantToCartById', variantId, productHandle);
        try {
            // УПРОЩЕННАЯ ЛОГИКА: используем только переданный variantId без дополнительных запросов
            console.log(`📦 Adding variant to cart: variantId=${variantId}, productHandle=${productHandle}`);

            // Находим вариант в уже загруженных продуктах каталога
            const catalogVariant = this.products.find(v => v.variant_id == variantId);
            if (!catalogVariant) {
                window.apiUtils.showNotification('Вариант товара не найден в каталоге', 'error');
                return;
            }

            // Создаем объект варианта для корзины на основе данных каталога
            const variantForCart = {
                id: catalogVariant.product_id,
                variant_id: catalogVariant.variant_id,
                name: catalogVariant.base_name || catalogVariant.name,
                base_name: catalogVariant.base_name || catalogVariant.name,
                brand: catalogVariant.brand,
                handle: catalogVariant.product_handle,
                price: catalogVariant.min_price_rub,
                min_price_rub: catalogVariant.min_price_rub,
                image_url: catalogVariant.image_url,
                memory: catalogVariant.memory,
                color: catalogVariant.color,
                sim_type: catalogVariant.sim_type,
                display_name: catalogVariant.name
            };

            console.log('Variant for cart:', variantForCart);
            await window.cart.addItem(variantForCart, catalogVariant.variant_id, 1);
        } catch (error) {
            console.error('Error adding variant to cart:', error);
            window.apiUtils.showNotification('Ошибка при добавлении в корзину', 'error');
        }
    }

    updateProductsCount(total) {
        const counter = document.getElementById('productsCount');
        if (counter) {
            counter.textContent = `(${total} товаров)`;
        }

        // Обновляем заголовок страницы
        const title = document.getElementById('catalogTitle');
        if (title) {
            if (this.selectedSubcategory) {
                const sub = this.findSubcategory(this.selectedSubcategory);
                title.textContent = sub ? sub.name : 'Каталог';
            } else if (this.selectedCategory) {
                const cat = this.categories.find(c => c.handle === this.selectedCategory);
                title.textContent = cat ? cat.name : 'Каталог';
            } else {
                title.textContent = 'Все товары';
            }
        }

        // Обновляем breadcrumb
        this.updateBreadcrumb();
    }

    findSubcategory(handle) {
        for (const category of this.categories) {
            if (category.subcategories) {
                const sub = category.subcategories.find(s => s.handle === handle);
                if (sub) return sub;
            }
        }
        return null;
    }

    updateBreadcrumb() {
        const breadcrumb = document.getElementById('currentBreadcrumb');
        if (!breadcrumb) return;

        let text = 'Каталог';

        if (this.selectedCategory) {
            const cat = this.categories.find(c => c.handle === this.selectedCategory);
            if (cat) {
                text = cat.name;

                if (this.selectedSubcategory) {
                    const sub = this.findSubcategory(this.selectedSubcategory);
                    if (sub) {
                        text += ` → ${sub.name}`;
                    }
                }
            }
        }

        breadcrumb.textContent = text;
    }

    updatePagination() {
        const container = document.getElementById('pagination');
        const loadMoreBtn = document.getElementById('loadMoreBtn');

        if (!container || !loadMoreBtn) return;

        // Показываем либо пагинацию, либо кнопку "показать еще"
        if (this.totalPages <= 1) {
            container.style.display = 'none';
            loadMoreBtn.style.display = 'none';
            return;
        }

        // Используем кнопку "показать еще" для простоты
        container.style.display = 'none';
        loadMoreBtn.style.display = this.currentPage < this.totalPages ? 'block' : 'none';
    }

    setView(view) {
        this.currentView = view;

        const grid = document.getElementById('productsGrid');
        const buttons = document.querySelectorAll('.view-btn');

        if (grid) {
            grid.className = `products-grid ${view}-view`;
        }

        buttons.forEach(btn => {
            btn.classList.toggle('active', btn.dataset.view === view);
        });

        this.renderProducts();
    }

    async applySorting() {
        const select = document.getElementById('sortSelect');
        if (select) {
            this.currentSort = select.value;
            await this.loadProducts();
        }
    }

    async applyPriceFilter() {
        const minPrice = document.getElementById('minPrice');
        const maxPrice = document.getElementById('maxPrice');

        this.currentFilters = {};

        if (minPrice && minPrice.value) {
            this.currentFilters.min_price = minPrice.value;
        }

        if (maxPrice && maxPrice.value) {
            this.currentFilters.max_price = maxPrice.value;
        }

        await this.loadProducts();
    }

    async searchProducts() {
        await this.loadProducts();
    }

    async loadMoreProducts() {
        if (this.currentPage < this.totalPages) {
            await this.loadProducts(true);
        }
    }

    clearFilters() {
        this.currentFilters = {};
        this.selectedCategory = null;
        this.selectedSubcategory = null;

        // Очищаем инпуты
        const inputs = ['minPrice', 'maxPrice', 'searchInput'];
        inputs.forEach(id => {
            const input = document.getElementById(id);
            if (input) input.value = '';
        });

        // Обновляем URL
        window.history.pushState({}, '', '/catalog');

        // Перезагружаем
        this.loadProducts();
        this.renderCategories();
    }

    initializeFilters() {
        // Здесь можно инициализировать дополнительные фильтры
    }

    bindEvents() {
        // Поиск по Enter
        const searchInput = document.getElementById('searchInput');
        if (searchInput) {
            searchInput.addEventListener('keypress', (e) => {
                if (e.key === 'Enter') {
                    this.searchProducts();
                }
            });
        }
    }

    showLoading() {
        const spinner = document.getElementById('loadingSpinner');
        if (spinner) spinner.style.display = 'flex';
    }

    hideLoading() {
        const spinner = document.getElementById('loadingSpinner');
        if (spinner) spinner.style.display = 'none';
    }

    showError(message) {
        const grid = document.getElementById('productsGrid');
        if (grid) {
            grid.innerHTML = `
                <div class="error-message">
                    <i class="fas fa-exclamation-triangle"></i>
                    <h3>Ошибка</h3>
                    <p>${message}</p>
                    <button onclick="catalogManager.loadProducts()" class="btn btn-outline">
                        Попробовать снова
                    </button>
                </div>
            `;
        }
    }
}

// Глобальные функции для onclick handlers
function setView(view) {
    window.catalogManager.setView(view);
}

function applySorting() {
    window.catalogManager.applySorting();
}

function applyPriceFilter() {
    window.catalogManager.applyPriceFilter();
}

function searchProducts() {
    window.catalogManager.searchProducts();
}

function loadMoreProducts() {
    window.catalogManager.loadMoreProducts();
}

// Инициализация при загрузке страницы
document.addEventListener('DOMContentLoaded', () => {
    // Проверяем, что мы на странице каталога
    if (window.location.pathname === '/catalog' || window.location.pathname.includes('/catalog')) {
        window.catalogManager = new CatalogManager();
    }
});

// Экспорт для использования в других модулях
if (typeof module !== 'undefined' && module.exports) {
    module.exports = CatalogManager;
}