// Unified API Manager с кэшированием и дедупликацией запросов
class APIManager {
    constructor() {
        this.cache = new Map();
        this.pendingRequests = new Map();
        this.api = null; // Will be set when window.api is available

        // Wait for API to be ready
        this.waitForAPI();
    }

    async waitForAPI() {
        let attempts = 0;
        const maxAttempts = 50; // 5 seconds max wait

        while (!window.api && attempts < maxAttempts) {
            await new Promise(resolve => setTimeout(resolve, 100));
            attempts++;
        }

        if (window.api) {
            this.api = window.api;
            console.log('APIManager: API client ready');
        } else {
            console.error('APIManager: API client not available after waiting');
        }
    }

    // Get API client, wait if not ready
    async getAPI() {
        if (this.api) return this.api;

        await this.waitForAPI();
        return this.api;
    }

    // Генерация ключа кэша из параметров
    _getCacheKey(endpoint, params = {}) {
        const sortedParams = Object.keys(params)
            .sort()
            .reduce((result, key) => {
                result[key] = params[key];
                return result;
            }, {});

        return `${endpoint}?${JSON.stringify(sortedParams)}`;
    }

    // Проверка актуальности кэша (5 минут)
    _isCacheValid(cacheEntry) {
        return Date.now() - cacheEntry.timestamp < 5 * 60 * 1000;
    }

    // Универсальный метод с кэшированием и дедупликацией
    async _cachedRequest(cacheKey, requestFn) {
        // Проверяем кэш
        const cached = this.cache.get(cacheKey);
        if (cached && this._isCacheValid(cached)) {
            return cached.data;
        }

        // Проверяем, есть ли уже такой запрос в процессе
        if (this.pendingRequests.has(cacheKey)) {
            return this.pendingRequests.get(cacheKey);
        }

        // Выполняем запрос
        const promise = requestFn().then(data => {
            // Сохраняем в кэш
            this.cache.set(cacheKey, {
                data,
                timestamp: Date.now()
            });

            // Удаляем из списка ожидающих
            this.pendingRequests.delete(cacheKey);

            return data;
        }).catch(error => {
            // Удаляем из списка ожидающих при ошибке
            this.pendingRequests.delete(cacheKey);
            throw error;
        });

        // Добавляем в список ожидающих
        this.pendingRequests.set(cacheKey, promise);

        return promise;
    }

    // Загрузка вариантов товаров с кэшированием
    async loadVariants(params = {}) {
        const cacheKey = this._getCacheKey('/api/v1/catalog/variants', params);

        return this._cachedRequest(cacheKey, async () => {
            const api = await this.getAPI();
            if (!api) {
                throw new Error('API client not available');
            }
            return api.getProductVariants(params);
        });
    }

    // Загрузка категорий с кэшированием
    async loadCategories() {
        const cacheKey = this._getCacheKey('/api/v1/catalog/categories');

        return this._cachedRequest(cacheKey, async () => {
            const response = await fetch('/api/v1/catalog/categories');
            if (!response.ok) {
                throw new Error(`Failed to load categories: ${response.status}`);
            }
            return response.json();
        });
    }

    // Загрузка продуктов с кэшированием
    async loadProducts(params = {}) {
        const cacheKey = this._getCacheKey('/api/v1/catalog/products', params);

        return this._cachedRequest(cacheKey, async () => {
            const api = await this.getAPI();
            if (!api) {
                throw new Error('API client not available');
            }
            return api.getOldProducts(params);
        });
    }

    // Загрузка одного товара
    async loadProduct(handle) {
        const cacheKey = this._getCacheKey(`/api/v1/products/${handle}`);

        return this._cachedRequest(cacheKey, async () => {
            const api = await this.getAPI();
            if (!api) {
                throw new Error('API client not available');
            }
            return api.getProduct(handle);
        });
    }

    // Поиск товаров
    async searchProducts(query, params = {}) {
        const searchParams = { ...params, q: query };
        return this.loadVariants(searchParams);
    }

    // Очистка кэша
    clearCache() {
        this.cache.clear();
        this.pendingRequests.clear();
    }

    // Очистка старого кэша
    cleanupCache() {
        for (const [key, entry] of this.cache.entries()) {
            if (!this._isCacheValid(entry)) {
                this.cache.delete(key);
            }
        }
    }

    // Предзагрузка данных
    async preloadData() {
        try {
            // Предзагружаем категории и популярные товары
            await Promise.all([
                this.loadCategories(),
                this.loadVariants({ limit: 12 }), // Популярные товары для карусели
            ]);
        } catch (error) {
            console.warn('Failed to preload data:', error);
        }
    }

    // Получение статистики кэша
    getCacheStats() {
        let validEntries = 0;
        let expiredEntries = 0;

        for (const entry of this.cache.values()) {
            if (this._isCacheValid(entry)) {
                validEntries++;
            } else {
                expiredEntries++;
            }
        }

        return {
            totalEntries: this.cache.size,
            validEntries,
            expiredEntries,
            pendingRequests: this.pendingRequests.size
        };
    }
}

// Создаем глобальный экземпляр
const apiManager = new APIManager();

// Автоматическая очистка старого кэша каждые 10 минут
setInterval(() => {
    apiManager.cleanupCache();
}, 10 * 60 * 1000);

// Export for use in modules
if (typeof module !== 'undefined' && module.exports) {
    module.exports = apiManager;
}

// Make globally available
window.apiManager = apiManager;