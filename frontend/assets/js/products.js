// Products manager
class ProductsManager {
    constructor() {
        this.products = [];
        this.currentPage = 1;
        this.totalPages = 1;
        this.isLoading = false;
        this.searchQuery = '';
        this.currentFilters = {};
        this.initializeProducts();
    }

    // Initialize products loading
    async initializeProducts() {
        // Популярные товары теперь загружаются в карусели
        // Здесь можно добавить загрузку обычного каталога если нужно
    }

    // Load popular products from API
    async loadPopularProducts() {
        if (this.isLoading) return;

        this.isLoading = true;
        this.showLoading();

        try {
            const response = await fetch('/api/v1/catalog/popular');
            const data = await response.json();

            this.products = data.items || [];
            this.renderProducts();
            this.hideLoadMoreButton(); // Скрываем кнопку "Показать еще" для популярных товаров

        } catch (error) {
            console.error('Ошибка загрузки популярных товаров:', error);
            this.showError('Не удалось загрузить популярные товары');
        } finally {
            this.isLoading = false;
            this.hideLoading();
        }
    }

    // Load products from API
    async loadProducts(append = false) {
        if (this.isLoading) return;

        this.isLoading = true;
        this.showLoading();

        try {
            const params = {
                page: append ? this.currentPage + 1 : 1,
                limit: 12,
                ...this.currentFilters
            };

            if (this.searchQuery) {
                params.q = this.searchQuery;
            }

            const response = await window.api.getProducts(params);

            if (append) {
                this.products = [...this.products, ...response.products];
                this.currentPage += 1;
            } else {
                this.products = response.products;
                this.currentPage = 1;
            }

            this.totalPages = Math.ceil(response.total / params.limit);
            this.renderProducts();
            this.updateLoadMoreButton();

        } catch (error) {
            window.apiUtils.handleApiError(error);
            this.showError('Не удалось загрузить товары');
        } finally {
            this.isLoading = false;
            this.hideLoading();
        }
    }

    // Show loading spinner
    showLoading() {
        window.UIUtils.showLoading('productsGrid', 'Загрузка товаров...');
    }

    // Hide loading spinner
    hideLoading() {
        window.UIUtils.hideLoading('productsGrid');
    }

    // Show error message
    showError(message) {
        window.UIUtils.showError('productsGrid', message, 'products.loadProducts()');
    }

    // Render products grid
    renderProducts() {
        const productsGrid = document.getElementById('productsGrid');
        if (!productsGrid) return;

        if (this.products.length === 0) {
            productsGrid.innerHTML = window.UIComponents.createNoProducts();
            return;
        }

        productsGrid.innerHTML = window.UIComponents.createProductGrid(this.products, {
            onCardClick: 'products.showProductDetails',
            onAddToCart: 'products.addToCart'
        });

        // Add fade-in animation
        window.UIComponents.animateCards(productsGrid);
    }


    // Update load more button
    updateLoadMoreButton() {
        const loadMoreBtn = document.getElementById('loadMoreBtn');
        if (!loadMoreBtn) return;

        if (this.currentPage >= this.totalPages) {
            loadMoreBtn.style.display = 'none';
        } else {
            loadMoreBtn.style.display = 'block';
            loadMoreBtn.disabled = this.isLoading;
            loadMoreBtn.innerHTML = this.isLoading ?
                '<i class="fas fa-spinner fa-spin"></i> Загружаем...' :
                'Показать еще';
        }
    }

    hideLoadMoreButton() {
        const loadMoreBtn = document.getElementById('loadMoreBtn');
        if (loadMoreBtn) {
            loadMoreBtn.style.display = 'none';
        }
    }

    // Load more products
    async loadMore() {
        if (this.currentPage < this.totalPages && !this.isLoading) {
            await this.loadProducts(true);
        }
    }

    // Search products
    async search(query) {
        this.searchQuery = query.trim();
        await this.loadProducts();
    }

    // Apply filters
    async applyFilters(filters) {
        this.currentFilters = { ...filters };
        await this.loadProducts();
    }

    // Search by category
    async searchByCategory(category) {
        this.currentFilters = { category };
        this.searchQuery = '';

        // Update search input
        const searchInput = document.getElementById('searchInput');
        if (searchInput) {
            searchInput.value = '';
        }

        await this.loadProducts();

        // Scroll to products section
        const productsSection = document.getElementById('productsSection');
        if (productsSection) {
            productsSection.scrollIntoView({ behavior: 'smooth' });
        }
    }

    // Apply sorting
    async applySorting() {
        const sortSelect = document.getElementById('sortSelect');
        if (sortSelect) {
            this.currentFilters.sort = sortSelect.value;
            await this.loadProducts();
        }
    }

    // Apply price filter
    async applyPriceFilter() {
        const minPrice = document.getElementById('minPrice').value;
        const maxPrice = document.getElementById('maxPrice').value;

        const filters = { ...this.currentFilters };

        if (minPrice) filters.min_price = parseInt(minPrice);
        if (maxPrice) filters.max_price = parseInt(maxPrice);

        // Remove price filters if inputs are empty
        if (!minPrice) delete filters.min_price;
        if (!maxPrice) delete filters.max_price;

        this.currentFilters = filters;
        await this.loadProducts();
    }

    // Add product to cart - deprecated, use addVariantToCart instead
    async addToCart(productHandle) {
        // Показать модальное окно выбора варианта вместо автоматического добавления
        this.showProductDetails(productHandle);
    }

    // Show product details
    async showProductDetails(productHandle) {
        try {
            const product = await window.api.getProduct(productHandle);
            this.showProductModal(product);
        } catch (error) {
            window.apiUtils.handleApiError(error);
        }
    }

    // Show product modal
    showProductModal(product) {
        const modalHTML = `
            <div id="productModal" class="modal show">
                <div class="modal-content" style="max-width: 800px;">
                    <div class="modal-header">
                        <h2>${product.name}</h2>
                        <button class="close-btn" onclick="closeModal('productModal')">&times;</button>
                    </div>
                    <div class="product-modal-content">
                        <div class="product-modal-grid">
                            <div class="product-modal-image">
                                ${product.image_url ?
                                    `<img src="${product.image_url}" alt="${product.name}" />` :
                                    `<div class="placeholder"><i class="fas fa-mobile-alt"></i></div>`
                                }
                            </div>
                            <div class="product-modal-info">
                                <div class="product-modal-description">
                                    <p>${product.description || 'Описание товара отсутствует'}</p>
                                </div>

                                ${product.variants && product.variants.length > 0 ? `
                                    <div class="product-variants">
                                        <h4>Варианты:</h4>
                                        <div class="variants-list">
                                            ${product.variants.map(variant => `
                                                <div class="variant-item ${variant.available <= 0 ? 'out-of-stock' : ''}">
                                                    <div class="variant-info">
                                                        <span class="variant-name">
                                                            ${variant.memory || ''} ${variant.color || ''}
                                                        </span>
                                                        <span class="variant-price">
                                                            ${window.apiUtils.formatPrice(variant.price)}
                                                        </span>
                                                    </div>
                                                    <button class="btn btn-sm ${variant.available <= 0 ? 'btn-outline' : 'btn-primary'}"
                                                            onclick="products.addVariantToCart(${variant.id}, '${product.handle}')"
                                                            ${variant.available <= 0 ? 'disabled' : ''}>
                                                        ${variant.available <= 0 ? 'Нет в наличии' : 'В корзину'}
                                                    </button>
                                                </div>
                                            `).join('')}
                                        </div>
                                    </div>
                                ` : ''}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        `;

        // Remove existing modal
        const existingModal = document.getElementById('productModal');
        if (existingModal) {
            existingModal.remove();
        }

        // Add modal to page
        document.body.insertAdjacentHTML('beforeend', modalHTML);

        // Add styles for product modal
        if (!document.getElementById('product-modal-styles')) {
            const styles = document.createElement('style');
            styles.id = 'product-modal-styles';
            styles.textContent = `
                .product-modal-grid {
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 32px;
                    margin: 20px 0;
                }

                .product-modal-image {
                    text-align: center;
                }

                .product-modal-image img {
                    max-width: 100%;
                    height: auto;
                    border-radius: 8px;
                }

                .product-modal-image .placeholder {
                    width: 200px;
                    height: 200px;
                    background: #f8f9fa;
                    border-radius: 8px;
                    display: flex;
                    align-items: center;
                    justify-content: center;
                    font-size: 48px;
                    color: #dee2e6;
                    margin: 0 auto;
                }

                .product-modal-description {
                    margin-bottom: 24px;
                    line-height: 1.6;
                    color: #6c757d;
                }

                .product-variants h4 {
                    margin-bottom: 16px;
                    color: #2c3e50;
                }

                .variant-item {
                    display: flex;
                    justify-content: space-between;
                    align-items: center;
                    padding: 12px;
                    border: 1px solid #e9ecef;
                    border-radius: 8px;
                    margin-bottom: 8px;
                }

                .variant-item.out-of-stock {
                    opacity: 0.6;
                    background: #f8f9fa;
                }

                .variant-info {
                    flex: 1;
                }

                .variant-name {
                    display: block;
                    font-weight: 500;
                    color: #2c3e50;
                }

                .variant-price {
                    color: #2c3e50;
                    font-weight: 600;
                }

                .error-message,
                .no-products {
                    grid-column: 1 / -1;
                    text-align: center;
                    padding: 60px 20px;
                    color: #6c757d;
                }

                .error-message i,
                .no-products i {
                    font-size: 48px;
                    margin-bottom: 16px;
                    display: block;
                }

                .out-of-stock-badge {
                    position: absolute;
                    top: 8px;
                    right: 8px;
                    background: #dc3545;
                    color: white;
                    padding: 4px 8px;
                    border-radius: 4px;
                    font-size: 12px;
                    font-weight: 500;
                }

                @media (max-width: 768px) {
                    .product-modal-grid {
                        grid-template-columns: 1fr;
                        gap: 20px;
                    }
                }
            `;
            document.head.appendChild(styles);
        }
    }

    // Add specific variant to cart
    async addVariantToCart(variantId, productHandle) {
        try {
            const product = await window.api.getProduct(productHandle);
            const variant = product.variants.find(v => v.id === variantId);

            if (!variant) {
                window.apiUtils.showNotification('Вариант товара не найден', 'error');
                return;
            }

            const productWithVariant = {
                ...product,
                memory: variant.memory,
                color: variant.color,
                sim_type: variant.sim_type,
                display_name: `${product.name}${variant.memory ? ' (' + variant.memory : ''}${variant.color ? ', ' + variant.color : ''}${variant.sim_type ? ', ' + variant.sim_type : ''}${variant.memory || variant.color || variant.sim_type ? ')' : ''}`
            };

            window.cart.addItem(productWithVariant, variantId, 1);
            closeModal('productModal');
        } catch (error) {
            window.apiUtils.handleApiError(error);
        }
    }
}

// Initialize global products manager
window.products = new ProductsManager();

// Global functions for HTML onclick handlers
function searchProducts() {
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        window.products.search(searchInput.value);
    }
}

function searchByCategory(category) {
    window.products.searchByCategory(category);
}

function applySorting() {
    window.products.applySorting();
}

function applyPriceFilter() {
    window.products.applyPriceFilter();
}

function loadMoreProducts() {
    window.products.loadMore();
}

// Search input handling
document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        // Debounced search on input
        const debouncedSearch = window.apiUtils.debounce((query) => {
            window.products.search(query);
        }, 500);

        searchInput.addEventListener('input', (e) => {
            debouncedSearch(e.target.value);
        });

        // Search on Enter key
        searchInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                window.products.search(e.target.value);
            }
        });
    }

    // Price filter inputs
    const minPriceInput = document.getElementById('minPrice');
    const maxPriceInput = document.getElementById('maxPrice');

    if (minPriceInput && maxPriceInput) {
        const debouncedPriceFilter = window.apiUtils.debounce(() => {
            window.products.applyPriceFilter();
        }, 1000);

        minPriceInput.addEventListener('input', debouncedPriceFilter);
        maxPriceInput.addEventListener('input', debouncedPriceFilter);
    }
});

console.log('Products manager initialized');